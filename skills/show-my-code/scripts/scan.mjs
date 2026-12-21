#!/usr/bin/env node
/**
 * scan.mjs — fast, deterministic, read-only scan of a repo → scan.json (hints for writing codemap.json).
 *
 *   node scripts/scan.mjs <repoDir> [--out <file>]      (stdout JSON when --out is omitted)
 *   import { scan } from './scan.mjs'; const result = await scan(repoDir, opts)
 *
 * Safety (this runs on private code):
 *   - never executes or imports repo code; no network; the only subprocess is `git` via execFile
 *     with an argument array (no shell), found by absolute path in PATH (never from the repo or a
 *     relative PATH entry) and run with repo-level fsmonitor hooks disabled;
 *   - never reads the contents of sensitive files (.env, keys, credentials…) — only lists their paths;
 *   - never follows symlinks (O_NOFOLLOW + realpath containment); emits repo-relative paths only;
 *   - every pattern run over repo text has bounded backtracking (a hostile file cannot stall the scan), and
 *     manifest/config texts are size- and count-capped;
 *   - `--out` never writes through a symlink (lib/safe-write.mjs): a symlinked output folder, a symlinked
 *     folder between the repo and the output (however the path spells the repo), or a symlinked output file
 *     is refused; data goes to a new temp file that is renamed into place.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ensureOutDir, writeFileSafe } from './lib/safe-write.mjs';

const P = path.posix;
const MAX_BYTES = 1024 * 1024;
const DEFAULT_MAX_FILES = 50_000;
const EDGE_BYTE_BUDGET = 40_000; // keeps a typical scan.json well under ~80 KB so the agent can read it in one go
const MANIFEST_MAX_BYTES = 256 * 1024; // longer manifests are cut (a cut JSON manifest just parses as empty)
const MAX_MANIFESTS = 80; // only the shallowest manifests are kept in memory and parsed
const CONFIG_MAX_BYTES = 64 * 1024; // tsconfig/jsconfig/vercel.json
const MAX_TSCONFIGS = 1000;
const MAX_VERCEL_CONFIGS = 50;
const CAP = {
  languages: 8, tree: 50, tooling: 20, manifests: 25, manifestsWithScripts: 8, scripts: 12, services: 40, envVarNames: 80,
  entryPoints: 30, configs: 30, routes: 120, largest: 20, edges: 600, dirEdges: 100, hubs: 15, sensitive: 200,
};

// ───────────────────────── classification tables ─────────────────────────

const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.nuxt', 'out', 'coverage', 'vendor', 'target',
  '__pycache__', '.venv', 'venv', '.turbo', '.cache', '.show-my-code', '.vercel', '.svelte-kit', 'Pods',
  'DerivedData', '.hg', '.svn', '.gradle', '.dart_tool', '.pytest_cache', '.mypy_cache',
  '.ruff_cache', '.tox', '.nox', '.parcel-cache', '.expo', '.terraform', '.serverless', '.angular', '.yarn',
  '.pnpm-store', 'bower_components', '.output', '.eggs', 'site-packages', '.nyc_output', '__generated__',
  'storybook-static', '.docusaurus', '.wrangler', '.netlify', '.firebase', '.sass-cache',
]);
const isIgnoredSeg = (s) => IGNORE_DIRS.has(s) || s.endsWith('.egg-info');

// Agent / editor / CI tooling: never app code. Counted under `tooling` only (contents not read).
const TOOLING_DIRS = new Set([
  '.claude', '.cursor', '.codex', '.agents', '.agent', '.github', '.vscode', '.idea', '.husky', '.changeset',
  '.devcontainer', '.circleci', '.gitlab', '.windsurf', '.continue', '.zed', '.kiro', '.roo',
]);

const LOCKFILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock',
  'cargo.lock', 'gemfile.lock', 'poetry.lock', 'pipfile.lock', 'composer.lock', 'go.sum', 'pubspec.lock',
  'mix.lock', 'podfile.lock', 'uv.lock', 'pdm.lock', 'flake.lock', 'packages.lock.json', 'gradle.lockfile',
  'package.resolved', 'deno.lock', 'shrinkwrap.yaml', 'cartfile.resolved',
]);

const BINARY_EXT = new Set((
  'png jpg jpeg gif webp avif ico icns bmp tif tiff psd ai sketch fig heic heif svgz eps raw cr2 nef ' +
  'mp3 mp4 m4v mov avi mkv webm wav flac ogg oga m4a aac wma opus mid midi ' +
  'woff woff2 ttf otf eot ' +
  'zip gz tgz bz2 xz 7z rar tar jar war ear zst lz4 cab deb rpm ' +
  'pdf doc docx xls xlsx ppt pptx odt ods odp pages numbers keynote rtf ' +
  'exe dll so dylib a lib o obj class pyc pyo pyd whl egg wasm node bin dat db sqlite sqlite3 mdb accdb ' +
  'dmg iso img apk aab ipa xcarchive msi ' +
  'glb fbx blend 3ds stl usdz unitypackage ' +
  'parquet avro orc feather arrow pkl pickle npy npz h5 hdf5 onnx pt pth ckpt safetensors tflite mlmodel gguf ' +
  'lockb sav swf ttc car nib'
).split(/\s+/));

const GENERATED_FILE_RE = /(?:[.-]min\.(?:js|mjs|cjs|css)|\.bundle\.js|\.chunk\.js|\.map|\.pb\.go|_pb2(?:_grpc)?\.pyi?|\.g\.dart|\.freezed\.dart|\.generated\.[a-z]+|\.gen\.go)$/i;

const LANG_BY_EXT = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', pyi: 'Python', go: 'Go', rs: 'Rust', rb: 'Ruby', rake: 'Ruby', php: 'PHP',
  java: 'Java', kt: 'Kotlin', kts: 'Kotlin', swift: 'Swift', m: 'Objective-C', mm: 'Objective-C',
  c: 'C', h: 'C', cc: 'C++', cpp: 'C++', cxx: 'C++', hpp: 'C++', hh: 'C++', hxx: 'C++',
  cs: 'C#', fs: 'F#', fsx: 'F#', scala: 'Scala', clj: 'Clojure', cljs: 'Clojure', cljc: 'Clojure',
  ex: 'Elixir', exs: 'Elixir', erl: 'Erlang', hrl: 'Erlang', hs: 'Haskell', lua: 'Lua', dart: 'Dart',
  r: 'R', jl: 'Julia', sh: 'Shell', bash: 'Shell', zsh: 'Shell', fish: 'Shell', ps1: 'PowerShell', psm1: 'PowerShell',
  sql: 'SQL', html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'SCSS', sass: 'SCSS', less: 'Less', styl: 'Stylus',
  vue: 'Vue', svelte: 'Svelte', astro: 'Astro', mdx: 'MDX', graphql: 'GraphQL', gql: 'GraphQL',
  prisma: 'Prisma', proto: 'Protocol Buffers', sol: 'Solidity', zig: 'Zig', nim: 'Nim', elm: 'Elm',
  ml: 'OCaml', mli: 'OCaml', tf: 'Terraform', hcl: 'HCL', groovy: 'Groovy', gradle: 'Groovy', pl: 'Perl', pm: 'Perl',
  vb: 'Visual Basic', ejs: 'EJS', hbs: 'Handlebars', handlebars: 'Handlebars', pug: 'Pug', liquid: 'Liquid',
  twig: 'Twig', erb: 'ERB', cshtml: 'Razor', razor: 'Razor', xaml: 'XAML', wgsl: 'WGSL', glsl: 'GLSL', cu: 'CUDA',
};
const LANG_BY_NAME = { dockerfile: 'Dockerfile', makefile: 'Makefile', gnumakefile: 'Makefile', gemfile: 'Ruby', rakefile: 'Ruby', jenkinsfile: 'Groovy', justfile: 'Just' };
// Used only when a repo has no code at all (docs-only repos), so `languages` is never empty.
const DOC_LANG_BY_EXT = { md: 'Markdown', markdown: 'Markdown', rst: 'reStructuredText', txt: 'Text', json: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML', xml: 'XML', csv: 'CSV', ipynb: 'Jupyter Notebook' };

const JS_FAMILY = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'astro', 'mdx']);
const JS_RESOLVE_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.astro', '.mdx'];

// Sensitive: names only, contents are never read.
const SENSITIVE_NAME_RES = [
  /^\.env$/, /^\.env\./, /\.env$/, /\.pem$/, /\.key$/, /\.p12$/, /\.pfx$/, /^id_(?:rsa|dsa|ecdsa|ed25519)/,
  /\.keystore$/, /\.jks$/, /^credentials.*\.json$/, /^service[-_]?account.*\.json$/, /^secrets?\./,
  /^\.npmrc$/, /^\.netrc$/, /^_netrc$/, /^\.pypirc$/, /\.tfstate(?:\.backup)?$/, /\.tfvars$/, /^\.git-credentials$/,
  /^\.htpasswd$/, /\.ppk$/, /^\.pgpass$/, /^\.dockercfg$/, /\.kdbx$/, /^\.boto$/, /^\.s3cfg$/,
];
const SENSITIVE_OK = /^\.env\.(?:example|sample|template|dist)$/;
const SENSITIVE_DIR_SEGS = new Set(['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker']);

/** True if the repo-relative path names a file whose contents must never be read. */
export function isSensitivePath(rel) {
  const segs = String(rel).replace(/\\/g, '/').split('/').filter(Boolean);
  if (!segs.length) return false;
  if (segs.slice(0, -1).some((s) => SENSITIVE_DIR_SEGS.has(s.toLowerCase()))) return true;
  const base = segs[segs.length - 1].toLowerCase();
  if (SENSITIVE_OK.test(base)) return false;
  return SENSITIVE_NAME_RES.some((re) => re.test(base));
}

// Dependency-name → framework / external service. Names are lower-cased with `_` → `-` before matching.
const FRAMEWORKS = [
  ['Next.js', /^next$/], ['React', /^react$/], ['React Native', /^react-native$/], ['Expo', /^expo$/],
  ['Vue', /^vue$/], ['Nuxt', /^nuxt3?$/], ['Svelte', /^svelte$/], ['SvelteKit', /^@sveltejs\/kit$/], ['Astro', /^astro$/],
  ['Solid', /^solid-js$/], ['Angular', /^@angular\/core$/], ['Remix', /^@remix-run\/(?:react|node|serve)$/],
  ['React Router', /^react-router(?:-dom)?$/], ['Preact', /^preact$/], ['Qwik', /^@builder\.io\/qwik$/],
  ['Express', /^express$/], ['Fastify', /^fastify$/], ['Hono', /^hono$/], ['Koa', /^koa$/], ['NestJS', /^@nestjs\/core$/],
  ['tRPC', /^@trpc\/server$/], ['GraphQL', /^(?:graphql|@apollo\/server|@apollo\/client|apollo-server.*|graphene|strawberry-graphql)$/],
  ['Socket.IO', /^socket\.io$/], ['Prisma', /^(?:prisma|@prisma\/client)$/], ['Drizzle', /^drizzle-orm$/],
  ['TypeORM', /^typeorm$/], ['Sequelize', /^sequelize$/], ['Mongoose', /^mongoose$/], ['Kysely', /^kysely$/],
  ['Electron', /^electron$/], ['Tauri', /^(?:@tauri-apps\/api|tauri)$/], ['Vite', /^vite$/], ['Webpack', /^webpack$/],
  ['Tailwind', /^tailwindcss$/], ['Turborepo', /^turbo$/], ['Nx', /^nx$/], ['Vercel AI SDK', /^ai$/],
  ['Three.js', /^three$/], ['TanStack Query', /^@tanstack\/(?:react|vue|svelte|solid)-query$/], ['Redux', /^(?:@reduxjs\/toolkit|redux)$/],
  ['Zustand', /^zustand$/], ['Jest', /^jest$/], ['Vitest', /^vitest$/], ['Playwright', /^(?:playwright|@playwright\/test)$/],
  ['Cypress', /^cypress$/], ['Storybook', /^storybook$|^@storybook\/react$/], ['MCP SDK', /^@modelcontextprotocol\/sdk$/],
  ['Django', /^django$/], ['Flask', /^flask$/], ['FastAPI', /^fastapi$/], ['Starlette', /^starlette$/], ['SQLAlchemy', /^sqlalchemy$/],
  ['Pydantic', /^pydantic$/], ['Celery', /^celery$/], ['Streamlit', /^streamlit$/], ['Gradio', /^gradio$/],
  ['PyTorch', /^torch$/], ['TensorFlow', /^tensorflow$/], ['pandas', /^pandas$/], ['NumPy', /^numpy$/], ['Scrapy', /^scrapy$/],
  ['aiohttp', /^aiohttp$/], ['Typer', /^typer$/], ['Click', /^click$/], ['pytest', /^pytest$/], ['Litestar', /^litestar$/],
  ['Sanic', /^sanic$/], ['Tornado', /^tornado$/], ['Alembic', /^alembic$/], ['LangChain', /^langchain$/],
  ['Gin', /^github\.com\/gin-gonic\/gin$/], ['Echo', /^github\.com\/labstack\/echo(?:\/v\d+)?$/], ['Fiber', /^github\.com\/gofiber\/fiber(?:\/v\d+)?$/],
  ['Chi', /^github\.com\/go-chi\/chi(?:\/v\d+)?$/], ['Gorilla Mux', /^github\.com\/gorilla\/mux$/], ['Cobra', /^github\.com\/spf13\/cobra$/],
  ['gRPC', /^(?:google\.golang\.org\/grpc|grpcio|@grpc\/grpc-js|tonic)$/], ['GORM', /^gorm\.io\/gorm$/],
  ['Actix Web', /^actix-web$/], ['Axum', /^axum$/], ['Rocket', /^rocket$/], ['Tokio', /^tokio$/], ['Warp', /^warp$/],
  ['Diesel', /^diesel$/], ['SQLx', /^sqlx$/], ['Clap', /^clap$/], ['Bevy', /^bevy$/], ['Leptos', /^leptos$/], ['Yew', /^yew$/],
  ['Rails', /^rails$/], ['Sinatra', /^sinatra$/], ['Sidekiq', /^sidekiq$/], ['RSpec', /^rspec(?:-rails)?$/], ['Devise', /^devise$/],
  ['Laravel', /^laravel\/framework$/], ['Symfony', /^symfony\/(?:framework-bundle|symfony)$/], ['Slim', /^slim\/slim$/],
  ['Flutter', /^flutter$/], ['Riverpod', /^(?:flutter-)?riverpod$|^hooks-riverpod$/], ['Bloc', /^(?:flutter-)?bloc$/],
];

const SERVICES = [
  ['Stripe', /^(?:stripe|@stripe\/.+|stripe-go|async-stripe|github\.com\/stripe\/stripe-go.*)$/],
  ['OpenAI', /^(?:openai|@ai-sdk\/openai|@langchain\/openai|langchain-openai|ruby-openai|async-openai|github\.com\/sashabaranov\/go-openai|github\.com\/openai\/openai-go.*)$/],
  ['Anthropic', /^(?:anthropic|@anthropic-ai\/.+|@ai-sdk\/anthropic|@langchain\/anthropic|langchain-anthropic|github\.com\/anthropics\/anthropic-sdk-go.*)$/],
  ['Google Gemini', /^(?:@google\/generative-ai|@google\/genai|@ai-sdk\/google|google-generativeai|google-genai|google\.generativeai.*|google\.genai.*)$/],
  ['Vercel AI SDK', /^(?:ai|@ai-sdk\/.+)$/],
  ['Supabase', /^(?:supabase|@supabase\/.+|supabase-py|github\.com\/supabase-community\/.+)$/],
  ['Firebase', /^(?:firebase|firebase-admin|@firebase\/.+|@react-native-firebase\/.+|firebase-core|firebase-auth|cloud-firestore|firebase\.google\.com\/go.*)$/],
  ['AWS', /^(?:aws-sdk|@aws-sdk\/.+|boto3|botocore|aioboto3|aws-amplify|@aws-amplify\/.+|aws-sdk-.+|aws-config|github\.com\/aws\/aws-sdk-go.*)$/],
  ['Google Cloud', /^(?:@google-cloud\/.+|google-cloud-.+|google\.cloud.*|cloud\.google\.com\/go.*)$/],
  ['Azure', /^(?:@azure\/.+|azure-.+|azure\..+)$/],
  ['Vercel', /^@vercel\/(?:analytics|speed-insights|blob|kv|postgres|edge-config|og|functions|sdk|sandbox|queue|flags)$/],
  ['Cloudflare', /^(?:@cloudflare\/.+|cloudflare)$/],
  ['Resend', /^(?:resend|@react-email\/.+)$/], ['Twilio', /^(?:twilio|twilio-ruby|github\.com\/twilio\/.+)$/],
  ['SendGrid', /^(?:@sendgrid\/.+|sendgrid|sendgrid-ruby)$/], ['Postmark', /^postmark$/], ['Mailgun', /^(?:mailgun\.js|mailgun-js|mailgun)$/],
  ['Clerk', /^@clerk\/.+$/], ['Auth0', /^(?:auth0|@auth0\/.+|auth0-python)$/], ['NextAuth / Auth.js', /^(?:next-auth|@auth\/.+)$/],
  ['Better Auth', /^better-auth$/], ['Kinde', /^@kinde-oss\/.+$/], ['WorkOS', /^(?:@workos-inc\/.+|workos)$/],
  ['PostHog', /^(?:posthog|posthog-js|posthog-node|posthog-react-native)$/],
  ['Sentry', /^(?:@sentry\/.+|sentry-sdk|sentry-ruby|sentry-rails|github\.com\/getsentry\/sentry-go)$/],
  ['Mixpanel', /^(?:mixpanel|mixpanel-browser)$/], ['Segment', /^(?:@segment\/.+|analytics-node)$/], ['Amplitude', /^@amplitude\/.+$/],
  ['Datadog', /^(?:dd-trace|@datadog\/.+|datadog|ddtrace)$/], ['OpenTelemetry', /^(?:@opentelemetry\/.+|opentelemetry-.+|opentelemetry)$/],
  ['Redis', /^(?:redis|ioredis|@redis\/.+|aioredis|github\.com\/redis\/go-redis.*|github\.com\/go-redis\/redis.*)$/],
  ['Upstash', /^@upstash\/.+$/],
  ['MongoDB', /^(?:mongodb|mongoose|pymongo|motor|mongoid|go\.mongodb\.org\/mongo-driver.*)$/],
  ['PostgreSQL', /^(?:pg|postgres|pg-promise|@vercel\/postgres|psycopg|psycopg2|psycopg2-binary|asyncpg|tokio-postgres|github\.com\/jackc\/pgx.*|github\.com\/lib\/pq)$/],
  ['Neon', /^@neondatabase\/.+$/], ['PlanetScale', /^@planetscale\/.+$/], ['Turso', /^@libsql\/.+$/],
  ['MySQL', /^(?:mysql|mysql2|pymysql|mysqlclient|aiomysql|github\.com\/go-sql-driver\/mysql)$/],
  ['SQLite', /^(?:better-sqlite3|sqlite3|sqlite|rusqlite|github\.com\/mattn\/go-sqlite3)$/],
  ['Prisma', /^(?:prisma|@prisma\/.+|prisma-client-py)$/], ['Drizzle', /^(?:drizzle-orm|drizzle-kit)$/],
  ['Pinecone', /^(?:pinecone|pinecone-client|@pinecone-database\/.+)$/], ['Weaviate', /^(?:weaviate-client|weaviate-ts-client|weaviate)$/],
  ['Qdrant', /^(?:@qdrant\/.+|qdrant-client)$/], ['Chroma', /^(?:chromadb)$/],
  ['LangChain', /^(?:langchain|@langchain\/.+|langchain-.+|langgraph)$/], ['LlamaIndex', /^(?:llamaindex|llama-index.*)$/],
  ['Hugging Face', /^(?:@huggingface\/.+|huggingface-hub)$/], ['Hugging Face Transformers', /^transformers$/], ['Replicate', /^replicate$/],
  ['Groq', /^(?:groq|groq-sdk)$/], ['Mistral', /^(?:mistralai|@mistralai\/.+)$/], ['Cohere', /^(?:cohere|cohere-ai)$/],
  ['ElevenLabs', /^(?:elevenlabs|@elevenlabs\/.+)$/], ['Deepgram', /^(?:@deepgram\/.+|deepgram-sdk|deepgram)$/], ['AssemblyAI', /^assemblyai$/],
  ['Algolia', /^(?:algoliasearch|@algolia\/.+)$/], ['Elasticsearch', /^(?:@elastic\/elasticsearch|elasticsearch)$/],
  ['Meilisearch', /^meilisearch$/], ['Typesense', /^typesense$/],
  ['Slack', /^(?:@slack\/.+|slack-sdk|slack-bolt|slack-ruby-client)$/], ['Discord', /^(?:discord\.js|discord\.py|discord)$/],
  ['Telegram', /^(?:telegraf|node-telegram-bot-api|grammy|python-telegram-bot|telegram|aiogram)$/],
  ['WhatsApp', /whatsapp|^@whiskeysockets\/baileys$|^baileys$/], ['Kapso', /^(?:kapso|@kapso\/.+)$/],
  ['Composio', /^(?:composio|composio-core|composio-.+|@composio\/.+)$/], ['OpenRouter', /^(?:openrouter|@openrouter\/.+)$/],
  ['PGlite', /^@electric-sql\/pglite$/],
  ['GitHub API', /^(?:@octokit\/.+|octokit|pygithub|github)$/], ['Notion', /^(?:@notionhq\/client|notion-client)$/],
  ['Airtable', /^airtable$/], ['Google APIs', /^(?:googleapis|google-api-python-client|googleapiclient)$/],
  ['Shopify', /^(?:@shopify\/.+|shopifyapi)$/], ['PayPal', /^(?:@paypal\/.+|paypalrestsdk)$/], ['Paddle', /^@paddle\/.+$/],
  ['Lemon Squeezy', /^@lemonsqueezy\/.+$/], ['Cloudinary', /^cloudinary$/], ['UploadThing', /^(?:uploadthing|@uploadthing\/.+)$/],
  ['Pusher', /^(?:pusher|pusher-js)$/], ['Ably', /^ably$/], ['Mapbox', /^(?:@mapbox\/.+|mapbox-gl)$/],
  ['Google Maps', /^(?:@googlemaps\/.+|@react-google-maps\/api|googlemaps)$/],
  ['Kafka', /^(?:kafkajs|kafka-python|confluent-kafka|github\.com\/segmentio\/kafka-go)$/], ['RabbitMQ', /^(?:amqplib|pika|amqp)$/],
  ['BullMQ', /^(?:bullmq|bull)$/], ['Celery', /^celery$/], ['Inngest', /^inngest$/], ['Trigger.dev', /^@trigger\.dev\/.+$/],
  ['Convex', /^convex$/], ['Appwrite', /^(?:appwrite|node-appwrite)$/], ['PocketBase', /^pocketbase$/],
  ['MCP SDK', /^(?:@modelcontextprotocol\/.+|mcp|fastmcp)$/],
];

// Code that runs in-process (not an outside service the app talks to).
const LIBRARIES = new Set(['Drizzle', 'Prisma', 'MCP SDK', 'LangChain', 'LlamaIndex', 'Vercel AI SDK', 'OpenTelemetry',
  'SQLite', 'PGlite', 'Celery', 'BullMQ', 'Hugging Face Transformers']);

// Known public API hosts in source strings → service. Only the service name is reported, never the URL.
const HOST_SERVICES = [
  ['OpenAI', /(?:^|\.)openai\.com$|^chatgpt\.com$|\.openai\.azure\.com$/], ['Anthropic', /(?:^|\.)anthropic\.com$/],
  ['Meta Graph API', /^graph\.(?:facebook|instagram)\.com$/], ['WhatsApp', /^(?:api\.)?whatsapp\.com$|^wa\.me$/],
  ['Supabase', /\.supabase\.(?:co|com|in)$/], ['Stripe', /^(?:api|js|checkout|connect|files|uploads|m)\.stripe\.com$/],
  ['Kapso', /(?:^|\.)kapso\.ai$/], ['Composio', /(?:^|\.)composio\.dev$/], ['GitHub API', /^api\.github\.com$/],
  ['Slack', /^(?:api\.|hooks\.)?slack\.com$/], ['Telegram', /^api\.telegram\.org$/], ['Twilio', /(?:^|\.)twilio\.com$/],
  ['SendGrid', /^api\.sendgrid\.com$/], ['Resend', /^api\.resend\.com$/], ['Mailgun', /^api\.(?:eu\.)?mailgun\.net$/],
  ['Postmark', /^api\.postmarkapp\.com$/], ['Brevo', /^api\.(?:brevo|sendinblue)\.com$/],
  ['Google Gemini', /^generativelanguage\.googleapis\.com$/], ['Google Sheets', /^sheets\.googleapis\.com$/],
  ['Google Maps', /^maps\.googleapis\.com$/], ['Firebase', /\.firebaseio\.com$|^firestore\.googleapis\.com$|\.firebaseapp\.com$/],
  ['Google APIs', /(?:^|\.)googleapis\.com$/], ['Groq', /^api\.groq\.com$/], ['Mistral', /^api\.mistral\.ai$/],
  ['Cohere', /^api\.cohere\.(?:ai|com)$/], ['ElevenLabs', /^api\.elevenlabs\.io$/], ['Deepgram', /^api\.deepgram\.com$/],
  ['Replicate', /^api\.replicate\.com$/], ['OpenRouter', /^openrouter\.ai$/], ['Together AI', /^api\.together\.(?:xyz|ai)$/],
  ['Perplexity', /^api\.perplexity\.ai$/], ['xAI', /^api\.x\.ai$/], ['DeepSeek', /^api\.deepseek\.com$/],
  ['Hugging Face', /(?:^|\.)huggingface\.co$/], ['Notion', /^api\.notion\.com$/], ['Airtable', /^api\.airtable\.com$/],
  ['HubSpot', /^api\.hub(?:api|spot)\.com$/], ['Salesforce', /\.(?:salesforce|force)\.com$/], ['Linear', /^api\.linear\.app$/],
  ['Intercom', /^api\.intercom\.io$/], ['Shopify', /\.myshopify\.com$|^api\.shopify\.com$/], ['Calendly', /^api\.calendly\.com$/],
  ['Zoom', /^api\.zoom\.us$/], ['Discord', /^discord(?:app)?\.com$/], ['PayPal', /^api(?:-m)?\.(?:sandbox\.)?paypal\.com$/],
  ['Lemon Squeezy', /^api\.lemonsqueezy\.com$/], ['Paddle', /^(?:sandbox-)?api\.paddle\.com$/], ['Mapbox', /^api\.mapbox\.com$/],
  ['PostHog', /(?:^|\.)posthog\.com$/], ['Sentry', /(?:^|\.)sentry\.io$/], ['Upstash', /\.upstash\.io$/], ['Neon', /\.neon\.tech$/],
  ['AWS', /\.amazonaws\.com$/], ['Pinecone', /\.pinecone\.io$/], ['Cloudflare', /^api\.cloudflare\.com$/], ['Vercel', /^api\.vercel\.com$/],
  ['Clerk', /(?:^|\.)clerk\.(?:com|dev)$|\.clerk\.accounts\.dev$/], ['Auth0', /\.auth0\.com$/], ['Apollo', /^api\.apollo\.io$/],
  ['Algolia', /\.algolia(?:net)?\.(?:net|com)$/], ['Cloudinary', /^(?:api|res)\.cloudinary\.com$/], ['Typeform', /^api\.typeform\.com$/],
  ['Zapier', /^hooks\.zapier\.com$/], ['X (Twitter) API', /^api\.(?:twitter|x)\.com$/], ['LinkedIn API', /^api\.linkedin\.com$/],
  ['Apify', /^api\.apify\.com$/], ['Exa', /^api\.exa\.ai$/], ['Tavily', /^api\.tavily\.com$/], ['Firecrawl', /^api\.firecrawl\.dev$/],
];
const HOST_SKIP_RE = /^(?:docs|www|blog|help|support|status|community|learn)\./;
const URL_HOST_RE = /\b(?:https?|wss?):\/\/([A-Za-z0-9.-]+\.[A-Za-z]{2,})(?![A-Za-z0-9-])/g;
const QUOTED_HOST_RE = /['"`]((?:[a-z0-9-]+\.)+[a-z]{2,})(?=[/'"`:])/g;

// Env var name prefixes (after NEXT_PUBLIC_/VITE_/… is stripped) → service. Names only, never values.
const ENV_PREFIX_SERVICES = [
  ['Supabase', /^SUPABASE_/], ['Stripe', /^STRIPE_/], ['OpenAI', /^OPENAI_/], ['Anthropic', /^ANTHROPIC_/], ['Kapso', /^KAPSO_/],
  ['Composio', /^COMPOSIO_/], ['Twilio', /^TWILIO_/], ['SendGrid', /^SENDGRID_/], ['Resend', /^RESEND_/], ['Postmark', /^POSTMARK_/],
  ['Mailgun', /^MAILGUN_/], ['Clerk', /^CLERK_/], ['Auth0', /^AUTH0_/], ['PostHog', /^POSTHOG_/], ['Sentry', /^SENTRY_/],
  ['Upstash', /^UPSTASH_/], ['Pinecone', /^PINECONE_/], ['Firebase', /^FIREBASE_/], ['AWS', /^AWS_/],
  ['Google Gemini', /^(?:GEMINI|GOOGLE_GENERATIVE_AI|GOOGLE_AI)_/], ['Google Sheets', /^(?:GOOGLE_)?SHEETS?_/], ['Groq', /^GROQ_/],
  ['Mistral', /^MISTRAL_/], ['ElevenLabs', /^ELEVEN_?LABS_/], ['Deepgram', /^DEEPGRAM_/], ['Slack', /^SLACK_/], ['Telegram', /^TELEGRAM_/],
  ['WhatsApp', /^WHATSAPP_|^WA_PHONE/], ['Meta Graph API', /^(?:META_(?:GRAPH|APP|WEBHOOK|ACCESS|VERIFY|PAGE|PIXEL|LEADS?)|FACEBOOK_|FB_)/],
  ['Notion', /^NOTION_/], ['Airtable', /^AIRTABLE_/], ['HubSpot', /^HUBSPOT_/], ['Shopify', /^SHOPIFY_/], ['Algolia', /^ALGOLIA_/],
  ['Mapbox', /^MAPBOX_/], ['Cloudinary', /^CLOUDINARY_/], ['UploadThing', /^UPLOADTHING_/], ['Pusher', /^PUSHER_/],
  ['Vercel', /^(?:VERCEL_|BLOB_READ_WRITE_TOKEN|KV_REST_API_)/], ['OpenRouter', /^OPENROUTER_/], ['Replicate', /^REPLICATE_/],
  ['Hugging Face', /^(?:HUGGING_?FACE|HF)_/], ['Cohere', /^COHERE_/], ['Perplexity', /^PERPLEXITY_/], ['xAI', /^XAI_/],
  ['DeepSeek', /^DEEPSEEK_/], ['Neon', /^NEON_/], ['Turso', /^TURSO_/], ['MongoDB', /^MONGO(?:DB)?_/], ['Redis', /^REDIS_/],
  ['GitHub API', /^GITHUB_(?:TOKEN|APP|CLIENT|PAT)/], ['Linear', /^LINEAR_/], ['Apify', /^APIFY_/], ['Exa', /^EXA_/], ['Tavily', /^TAVILY_/],
];
const ENV_PUBLIC_PREFIX_RE = /^(?:NEXT_PUBLIC_|VITE_|PUBLIC_|EXPO_PUBLIC_|REACT_APP_|NUXT_PUBLIC_|NUXT_|GATSBY_)/;

// Brand names written in app code (comments, identifiers, strings). Weak evidence: needs ≥ 2 files.
const MENTION_SERVICES = {
  Supabase: 'Supabase', Stripe: 'Stripe', Kapso: 'Kapso', Composio: 'Composio', Twilio: 'Twilio', SendGrid: 'SendGrid',
  PostHog: 'PostHog', Sentry: 'Sentry', Pinecone: 'Pinecone', Upstash: 'Upstash', Cloudflare: 'Cloudflare', Firebase: 'Firebase',
  OpenAI: 'OpenAI', Codex: 'OpenAI', Anthropic: 'Anthropic', WhatsApp: 'WhatsApp', Telegram: 'Telegram', Shopify: 'Shopify',
  HubSpot: 'HubSpot', Salesforce: 'Salesforce', Airtable: 'Airtable', Mailgun: 'Mailgun', Algolia: 'Algolia', Mapbox: 'Mapbox',
  Auth0: 'Auth0', Mixpanel: 'Mixpanel', Intercom: 'Intercom', Zapier: 'Zapier', Calendly: 'Calendly', Gemini: 'Google Gemini',
  Groq: 'Groq', ElevenLabs: 'ElevenLabs', Deepgram: 'Deepgram', OpenRouter: 'OpenRouter', Redis: 'Redis', MongoDB: 'MongoDB',
  DynamoDB: 'AWS', BigQuery: 'Google Cloud', Snowflake: 'Snowflake', RabbitMQ: 'RabbitMQ', Inngest: 'Inngest', Appwrite: 'Appwrite',
};
const MENTION_RE = new RegExp(`\\b(${Object.keys(MENTION_SERVICES).join('|')})\\b`, 'g');

// Hosting / platform config files (names only) → service.
const CONFIG_SERVICES = [
  ['Vercel', /^vercel\.json$/], ['Netlify', /^netlify\.toml$/], ['Fly.io', /^fly\.toml$/], ['Render', /^render\.ya?ml$/],
  ['Railway', /^railway\.(?:json|toml)$/], ['Cloudflare', /^wrangler\.(?:toml|json|jsonc)$/], ['Firebase', /^firebase\.json$/],
  ['Supabase', /(?:^|\/)supabase\/config\.toml$/],
];

// Tests (and their fixtures/mocks) are counted separately (totals.testFiles/testLines) and kept out of
// app totals, languages, tree, largestFiles, imports, routes and services.
const TEST_RE = /(?:^|\/)(?:__tests__|tests?|spec|e2e|__mocks__|__fixtures__|fixtures)\/|\.(?:test|spec)\.[^/]+$|(?:^|\/)test_[^/]+\.py$|_test\.(?:go|py)$/;

const normDep = (s) => String(s).toLowerCase().replace(/_/g, '-');
const matchTable = (table, dep) => { const d = normDep(dep); const out = []; for (const [name, re] of table) if (re.test(d)) out.push(name); return out; };

// ───────────────────────── small helpers ─────────────────────────

const extOf = (name) => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1).toLowerCase() : ''; };
const dirOf = (rel) => { const i = rel.lastIndexOf('/'); return i < 0 ? '' : rel.slice(0, i); };
const joinRel = (a, b) => (a ? (b ? `${a}/${b}` : a) : b);
const depth = (rel) => rel.split('/').length;

function langOf(base, ext) {
  const lower = base.toLowerCase();
  if (LANG_BY_NAME[lower]) return LANG_BY_NAME[lower];
  if (lower.startsWith('dockerfile') || ext === 'dockerfile') return 'Dockerfile';
  return LANG_BY_EXT[ext] || null;
}

/** Normalize `spec` against repo-relative dir `dir`; null if it escapes the repo. */
function normRel(dir, spec) {
  const n = P.normalize(joinRel(dir, spec));
  if (n === '.' || n === './') return '';
  if (n === '..' || n.startsWith('../') || n.startsWith('/')) return null;
  return n.replace(/\/+$/, '');
}

// Lenient JSON: strips line and block comments (outside strings), BOM and trailing commas. Null on failure.
function parseJsonLoose(text) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === '\\') { out += text[i + 1] ?? ''; i++; } else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && text[i + 1] === '*') { const end = text.indexOf('*/', i + 2); if (end < 0) break; i = end + 1; continue; }
    out += c;
  }
  out = out.replace(/^\uFEFF/, '').replace(/,(\s*[}\]])/g, '$1');
  try { return JSON.parse(out); } catch { return null; }
}

// Every pattern below starts only where its token starts (lookbehind), so each one is linear-time.
const SECRET_WORDS = 'token|key|secret|password|passwd|pwd|auth|credentials?|api[-_]?key';
const REDACT_RULES = [
  // provider key formats
  [/(?<![\w-])(?:(?:sk|rk|pk)_(?:live|test)_\w+|sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w+|(?:AKIA|ASIA)[0-9A-Z]{16}\b|xox[abprs]-[\w-]+|AIza[\w-]{30,}|eyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?)/g, '[redacted]'],
  // user:password@ in URLs
  [/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)[^\s:/@]+:[^\s/@]+@/gi, '$1[redacted]@'],
  // HTTP auth headers: -H 'Authorization: Bearer …', X-Api-Key: …, Cookie: …
  [/(?<![\w-])((?:Proxy-)?Authorization|Cookie|Api-?Key|X-[\w-]{0,40}?(?:Key|Token|Secret|Auth)[\w-]{0,40})([ \t]*:[ \t]*)[^'"\n]+/gi, '$1$2[redacted]'],
  // auth schemes: Bearer <token>, Basic <b64>, token <token> (env references like $TOKEN are kept)
  [/(?<![\w-])(Bearer|Basic|Token|Digest)([ \t]+)[\w.~+/=-]{8,}/gi, '$1$2[redacted]'],
  // CLI flags: --token X, --api-key=X, --password "X"; curl -u user:pass
  [new RegExp(`(?<![\\w-])(--?[\\w-]{0,40}?(?:${SECRET_WORDS})[\\w-]{0,40})(=|[ \\t]+)(?!-)(?:"[^"]*"|'[^']*'|\\S+)`, 'gi'), '$1$2[redacted]'],
  [/(?<![\w-])(-u|--user)(=|[ \t]+)['"]?[^\s:'"]+:[^\s'"]+['"]?/g, '$1$2[redacted]'],
  // NAME_TOKEN=value
  [/(?<![A-Za-z0-9_])([A-Za-z0-9_]{0,60}(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)[A-Za-z0-9_]{0,60}=)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1[redacted]'],
  // long hex strings (API keys, hashes)
  [/(?<![\w-])(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{32,}(?![\w-])/gi, '[redacted]'],
];

/** Redact obvious secrets from short strings we echo (e.g. package.json scripts). */
function redact(s) {
  let out = String(s).slice(0, 4000); // callers keep ≤ 140 chars; never run patterns over megabytes
  for (const [re, to] of REDACT_RULES) out = out.replace(re, to);
  return out;
}

const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);

/** Read a regular file without following symlinks. Returns { buf } or { skip }. */
function readNoFollow(abs) {
  if (!fs.constants.O_NOFOLLOW) {
    try { if (fs.lstatSync(abs).isSymbolicLink()) return { skip: 'symlink' }; } catch { return { skip: 'unreadable' }; }
  }
  let fd;
  try { fd = fs.openSync(abs, OPEN_FLAGS); } catch (e) {
    return { skip: e && (e.code === 'ELOOP' || e.code === 'EMLINK') ? 'symlink' : 'unreadable' };
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { skip: 'notfile' };
    if (st.size > MAX_BYTES) return { skip: 'large' };
    const buf = Buffer.allocUnsafe(st.size);
    let off = 0;
    while (off < st.size) { const n = fs.readSync(fd, buf, off, st.size - off, off); if (n <= 0) break; off += n; }
    return { buf: off === st.size ? buf : buf.subarray(0, off) };
  } catch { return { skip: 'unreadable' }; } finally { try { fs.closeSync(fd); } catch { /* ignore */ } }
}

function countBufLines(buf) {
  if (!buf.length) return 0;
  let n = 0;
  for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n++;
  return buf[buf.length - 1] === 10 ? n : n + 1;
}

// ───────────────────────── file listing ─────────────────────────

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

const realOrNull = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };

/** True when real path `child` is `parent` or inside it (case-insensitively on Windows). */
function isSameOrInside(child, parent, pathMod = path) {
  const fold = pathMod === path.win32 ? (s) => s.toLowerCase() : (s) => s;
  const rel = pathMod.relative(fold(parent), fold(child));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${pathMod.sep}`) && !pathMod.isAbsolute(rel));
}

/**
 * Absolute path of the `git` program, looked up in PATH so the scanned repo can never supply it. Running
 * `git` by bare name would let a repo plant its own: on Windows the working folder is searched before PATH,
 * and everywhere an empty or relative PATH entry ("", ".", "bin") means "relative to the working folder".
 * Such entries, and PATH folders inside the repo, are skipped. Returns null when no git is found (the scan
 * then walks the tree instead). `env`/`platform` are injectable for tests.
 */
export function findGit(repoAbs, { env = process.env, platform = process.platform } = {}) {
  const win = platform === 'win32';
  const pathMod = win ? path.win32 : path.posix;
  const key = win ? Object.keys(env).find((k) => k.toUpperCase() === 'PATH') : 'PATH';
  const raw = key && env[key] != null ? String(env[key]) : (win ? '' : '/usr/bin:/bin');
  const repoReal = realOrNull(repoAbs) ?? repoAbs;
  // libuv tries .com before .exe on Windows; .bat/.cmd cannot be started without a shell anyway.
  const names = win ? ['git.com', 'git.exe'] : ['git'];
  for (const entry of raw.split(win ? ';' : ':')) {
    const dir = win ? entry.trim().replace(/^"(.*)"$/, '$1') : entry;
    if (!dir || !pathMod.isAbsolute(dir) || (win && /^[\\/](?![\\/])/.test(dir))) continue; // "", ".", "bin", "\bin"
    const dirReal = realOrNull(dir);
    if (!dirReal || isSameOrInside(dirReal, repoReal, pathMod)) continue;
    for (const name of names) {
      const file = pathMod.join(dir, name);
      try {
        if (!fs.statSync(file).isFile()) continue;
        if (!win) fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch { /* not here */ }
    }
  }
  return null;
}

function gitList(rootAbs) {
  const git = findGit(rootAbs);
  if (!git) return Promise.resolve(null);
  // Windows: never let a bare program name resolve from the working folder (git is absolute anyway).
  if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath = '1';
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_CEILING_DIRECTORIES']) delete env[k];
  // `-C <repo>` with the skill's own folder as the working folder: nothing is started from inside the repo
  // (on Windows, a working folder is also searched for DLLs).
  const args = ['-C', rootAbs, '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.quotePath=false',
    'ls-files', '-co', '--exclude-standard', '-z', ...[...IGNORE_DIRS].map((d) => `--exclude=${d}/`)];
  return new Promise((resolve) => {
    try {
      execFile(git, args, { cwd: SCRIPT_DIR, env, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 60_000, windowsHide: true },
        (err, stdout) => resolve(err ? null : stdout.split('\0').filter(Boolean)));
    } catch { resolve(null); }
  });
}

function walk(rootAbs, limit, skipped) {
  const out = [];
  const stack = [''];
  while (stack.length && out.length < limit) {
    const rel = stack.pop();
    let entries;
    try { entries = fs.readdirSync(rel ? path.join(rootAbs, rel) : rootAbs, { withFileTypes: true }); } catch { continue; }
    entries.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
    for (const e of entries) {
      if (e.isSymbolicLink()) { skipped.symlink++; continue; } // never follow symlinks
      const r = joinRel(rel, e.name);
      if (e.isDirectory()) { if (!isIgnoredSeg(e.name)) stack.push(r); } else if (e.isFile()) out.push(r);
    }
  }
  return out;
}

// ───────────────────────── manifests ─────────────────────────

const MANIFEST_KIND = {
  'package.json': 'npm', 'requirements.txt': 'python', 'pyproject.toml': 'python', 'pipfile': 'python', 'setup.py': 'python',
  'go.mod': 'go', 'cargo.toml': 'cargo', 'gemfile': 'ruby', 'composer.json': 'composer', 'pubspec.yaml': 'dart',
};
const manifestKindOf = (base) => MANIFEST_KIND[base.toLowerCase()] || (/^requirements[-_.][\w.-]*\.txt$/i.test(base) ? 'python' : null);

/** Collect quoted strings inside `key = [ ... ]` arrays (TOML), tolerant of `]` inside strings. */
function tomlArrays(text, keyRe) {
  const out = [];
  const re = new RegExp(`^[ \\t]*${keyRe}[ \\t]*=[ \\t]*\\[`, 'gm');
  let m;
  while ((m = re.exec(text))) {
    let i = re.lastIndex;
    let q = null; let cur = '';
    for (; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === q) { out.push(cur); cur = ''; q = null; } else cur += c; continue; }
      if (c === '"' || c === "'") { q = c; continue; }
      if (c === '#') { while (i < text.length && text[i] !== '\n') i++; continue; }
      if (c === ']') break;
    }
    if (i > re.lastIndex) re.lastIndex = i; // resume after this array: unterminated arrays stay linear
  }
  return out;
}

function tomlSections(text) {
  const sections = [];
  let cur = { name: '', body: [] };
  for (const line of text.split(/\r?\n/)) {
    const h = /^[ \t]*\[{1,2}([^\]]+)\]{1,2}[ \t]*(?:#.*)?$/.exec(line);
    if (h) { sections.push(cur); cur = { name: h[1].trim().replace(/["']/g, ''), body: [] }; } else cur.body.push(line);
  }
  sections.push(cur);
  return sections;
}
const tomlKeys = (lines) => lines.map((l) => /^[ \t]*([A-Za-z0-9_.-]+)[ \t]*=/.exec(l)).filter(Boolean).map((m) => m[1]);
const pyReqName = (s) => (/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(s) || [])[1];
const TOML_NAME_RE = /^[ \t]*name[ \t]*=[ \t]*["']([^"'\n]+)["']/m;

/**
 * Index of the next match of global regex `re` at or after `from`. Memoized for non-decreasing `from`,
 * so a file full of unterminated blocks (`require (` with no `)`) is searched once, not once per block.
 */
function nextMatchIndex(text, re) {
  let at = -2; // -2: not searched yet; -1: no match after the last search start
  return (from) => {
    if (at === -2 || (at !== -1 && at < from)) { re.lastIndex = from; const m = re.exec(text); at = m ? m.index : -1; }
    return at;
  };
}

function parseManifest(rel, kind, text) {
  const base = P.basename(rel).toLowerCase();
  const m = { file: rel, kind, name: undefined, deps: [], scripts: undefined, pkg: null, module: undefined, frameworks: [] };
  try {
    if (base === 'package.json') {
      const j = parseJsonLoose(text);
      if (!j || typeof j !== 'object') return m;
      m.pkg = j;
      if (typeof j.name === 'string') m.name = j.name.slice(0, 100);
      for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        if (j[k] && typeof j[k] === 'object') m.deps.push(...Object.keys(j[k]));
      }
      if (j.scripts && typeof j.scripts === 'object') {
        const entries = Object.entries(j.scripts).filter(([, v]) => typeof v === 'string').slice(0, CAP.scripts);
        if (entries.length) m.scripts = Object.fromEntries(entries.map(([k, v]) => [k.slice(0, 60), redact(v).slice(0, 140)]));
      }
      if (j.workspaces) m.workspaces = true;
    } else if (base === 'composer.json') {
      const j = parseJsonLoose(text) || {};
      if (typeof j.name === 'string') m.name = j.name.slice(0, 100);
      for (const k of ['require', 'require-dev']) if (j[k] && typeof j[k] === 'object') m.deps.push(...Object.keys(j[k]));
    } else if (kind === 'python' && base.endsWith('.txt')) {
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith('#') || t.startsWith('-')) continue;
        const n = pyReqName(t); if (n) m.deps.push(n);
      }
    } else if (base === 'pyproject.toml') {
      const nm = TOML_NAME_RE.exec(text); if (nm) m.name = nm[1].slice(0, 100);
      for (const s of tomlArrays(text, '[A-Za-z0-9_-]*(?:dependencies|requires)')) { const n = pyReqName(s); if (n) m.deps.push(n); }
      for (const sec of tomlSections(text)) {
        if (/^project\.optional-dependencies$|^dependency-groups$/.test(sec.name)) {
          for (const s of tomlArrays(sec.body.join('\n'), '[A-Za-z0-9_.-]+')) { const n = pyReqName(s); if (n) m.deps.push(n); }
        }
        if (/^tool\.poetry(?:\.group\.[^.]+)?\.(?:dev-)?dependencies$/.test(sec.name)) m.deps.push(...tomlKeys(sec.body).filter((k) => k !== 'python'));
      }
    } else if (base === 'pipfile') {
      for (const sec of tomlSections(text)) if (/^(?:dev-)?packages$/.test(sec.name)) m.deps.push(...tomlKeys(sec.body));
    } else if (base === 'setup.py') {
      // Deliberately not executed: just pull quoted names from install_requires=[...].
      const head = /install_requires\s*=\s*\[/.exec(text);
      const end = head ? text.indexOf(']', head.index + head[0].length) : -1;
      if (end >= 0) {
        for (const q of text.slice(head.index + head[0].length, end).matchAll(/["']([^"']+)["']/g)) { const n = pyReqName(q[1]); if (n) m.deps.push(n); }
      }
    } else if (base === 'go.mod') {
      const mod = /^module[ \t]+(\S+)/m.exec(text); if (mod) { m.name = mod[1].slice(0, 100); m.module = mod[1]; }
      const blockRe = /^require[ \t]*\(/gm;
      const closeAt = nextMatchIndex(text, /^\)/gm);
      for (let b; (b = blockRe.exec(text));) {
        const start = b.index + b[0].length;
        const end = closeAt(start);
        if (end < 0) break;
        for (const l of text.slice(start, end).split('\n')) { const t = l.trim().split(/\s+/)[0]; if (t && !t.startsWith('//')) m.deps.push(t); }
        blockRe.lastIndex = end + 1;
      }
      for (const s of text.matchAll(/^require[ \t]+([^\s(]+)[ \t]+\S+/gm)) m.deps.push(s[1]);
    } else if (base === 'cargo.toml') {
      for (const sec of tomlSections(text)) {
        if (sec.name === 'package') { const nm = TOML_NAME_RE.exec(sec.body.join('\n')); if (nm) m.name = nm[1].slice(0, 100); }
        if (/(?:^|\.)(?:dev-|build-)?dependencies$/.test(sec.name)) m.deps.push(...tomlKeys(sec.body));
        const sub = /(?:^|\.)(?:dev-|build-)?dependencies\.([A-Za-z0-9_-]+)$/.exec(sec.name); if (sub) m.deps.push(sub[1]);
      }
    } else if (base === 'gemfile') {
      for (const g of text.matchAll(/^[ \t]*gem[ \t]+['"]([^'"\n]+)['"]/gm)) m.deps.push(g[1]);
    } else if (base === 'pubspec.yaml') {
      const nm = /^name:[ \t]*["']?([\w-]+)/m.exec(text); if (nm) m.name = nm[1].slice(0, 100);
      let inDeps = false;
      for (const line of text.split(/\r?\n/)) {
        if (/^\S/.test(line)) { inDeps = /^(?:dev_)?dependencies:\s*$/.test(line); continue; }
        const k = inDeps && /^ {2}([A-Za-z0-9_]+):/.exec(line); if (k) m.deps.push(k[1]);
      }
    }
  } catch { /* malformed manifest: keep what we have */ }
  m.deps = [...new Set(m.deps)];
  m.frameworks = [...new Set(m.deps.flatMap((d) => matchTable(FRAMEWORKS, d)))];
  return m;
}

// ───────────────────────── import extraction ─────────────────────────

// Import patterns must stay linear-time on hostile input (e.g. `import` followed by 20,000 newlines): no two
// adjacent quantifiers may match the same characters, and multi-line blocks are closed with nextMatchIndex.
// JS_STATIC_RE's optional clause starts with a non-space character and ends at the word `from`.
const JS_STATIC_RE = /(?:^|[^\w$.])(?:import|export)\s*(?:type\s+)?(?:[\w$*{},][\w$*{}\s,]{0,400}?\bfrom\s*)?['"]([^'"\n]+)['"]/g;
const JS_DYNAMIC_RE = /(?:^|[^\w$.])(?:import|require)\s*\(\s*['"`]([^'"`\n$]+)['"`]\s*\)/g;
const PY_IMPORT_RE = /^[ \t]*import[ \t]+([\w. \t,]+)/gm;
const PY_FROM_RE = /^[ \t]*from[ \t]+(\.+(?:\w[\w.]*)?|\w[\w.]*)[ \t]+import[ \t]+/gm; // names parsed in extractImports
const GO_BLOCK_RE = /^import[ \t]*\(/gm; // block closed at the next `)`
const GO_SINGLE_RE = /^import\s+(?:[\w.]+\s+)?"([^"]+)"/gm;
const RB_REQ_RE = /^[ \t]*(require_relative|require)[ \t]*(?:\([ \t]*)?['"]([^'"\n]+)['"]/gm;

function extractImports(family, text) {
  const specs = [];
  if (family === 'js') {
    for (const re of [JS_STATIC_RE, JS_DYNAMIC_RE]) { re.lastIndex = 0; for (const m of text.matchAll(re)) specs.push(m[1]); }
  } else if (family === 'py') {
    for (const m of text.matchAll(PY_IMPORT_RE)) {
      for (const part of m[1].split(',')) { const mod = part.trim().split(/\s+/)[0]; if (/^[\w.]+$/.test(mod)) specs.push({ mod, names: [] }); }
    }
    // `from x import a, b` or `from x import (a,\n b)`; an unclosed `(` falls back to the rest of the line.
    const closeAt = nextMatchIndex(text, /\)/g);
    PY_FROM_RE.lastIndex = 0;
    for (let m; (m = PY_FROM_RE.exec(text));) {
      const at = PY_FROM_RE.lastIndex;
      const close = text[at] === '(' ? closeAt(at) : -1;
      let list;
      if (close >= 0) { list = text.slice(at, close + 1); PY_FROM_RE.lastIndex = close + 1; }
      else { list = /^[^\n#;]*/.exec(text.slice(at, at + 4096))[0]; PY_FROM_RE.lastIndex = at + list.length; }
      if (!list) continue;
      const names = list.replace(/[()]/g, ' ').split(',').map((s) => s.trim().split(/\s+/)[0]).filter((s) => /^\w+$/.test(s || ''));
      specs.push({ mod: m[1], names });
    }
  } else if (family === 'go') {
    const closeAt = nextMatchIndex(text, /\)/g);
    GO_BLOCK_RE.lastIndex = 0;
    for (let m; (m = GO_BLOCK_RE.exec(text));) {
      const at = GO_BLOCK_RE.lastIndex;
      const close = closeAt(at);
      if (close < 0) break;
      for (const q of text.slice(at, close).matchAll(/"([^"\n]+)"/g)) specs.push(q[1]);
      GO_BLOCK_RE.lastIndex = close + 1;
    }
    for (const m of text.matchAll(GO_SINGLE_RE)) specs.push(m[1]);
  } else if (family === 'rb') {
    for (const m of text.matchAll(RB_REQ_RE)) specs.push({ rel: m[1] === 'require_relative', spec: m[2] });
  }
  return specs;
}

const STYLE_LANGS = new Set(['CSS', 'SCSS', 'Less', 'Stylus']);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const familyOf = (ext) => (JS_FAMILY.has(ext) ? 'js' : ext === 'py' ? 'py' : ext === 'go' ? 'go' : ext === 'rb' ? 'rb' : null);
const NODE_BUILTINS = new Set(builtinModules.map((m) => m.replace(/^node:/, '').split('/')[0]));
function bareName(spec) {
  const m = /^((?:@[A-Za-z0-9][\w.-]*\/)?[A-Za-z0-9][\w.-]*)/.exec(spec);
  return m ? m[1] : null;
}

// Fallback "this file defines routes" checks, used when no route string could be extracted.
const ROUTE_CONTENT = {
  js: /\b(?:app|router|server|fastify|routes?)\s*\.\s*(?:get|post|put|patch|delete|all|options|head|route)\s*\(/,
  py: /^[ \t]*@[ \t]*[\w.]+\.(?:get|post|put|patch|delete|route|api_route|websocket)\s*\(/m,
  go: /\.(?:HandleFunc|Handle|GET|POST|PUT|PATCH|DELETE)\s*\(/,
  rb: /^[ \t]*(?:get|post|put|patch|delete)[ \t]+['"]\//m,
};

// ───────────────────────── routes ─────────────────────────

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const SERVER_IMPORT_RE = /\bfrom\s+['"](?:hono|express|fastify|koa|@koa\/router|koa-router|elysia|itty-router|h3|polka|@hono\/[\w-]+)['"]|\brequire\(\s*['"](?:express|fastify|koa|koa-router|@koa\/router|hono|polka)['"]\s*\)/;
const JS_ROUTE_RE = /(?<![\w$])([A-Za-z_$][\w$]*)\s*\.\s*(get|post|put|patch|delete|all|options|head|route)\s*\(\s*(['"`])(\/[^'"`\s]*)\3/g;
const STRONG_RECEIVER = /^(?:app|router|server|fastify|routes?|hono|[A-Za-z_$][\w$]*(?:Router|Routes))$/;
const WEAK_RECEIVER = /^(?:api|r|v\d+|[A-Za-z_$][\w$]*(?:App|Api|Server))$/; // only in files importing a server framework
const JSX_ROUTE_RE = /<Route\b[^>]{0,500}?\bpath\s*=\s*(?:\{\s*)?(['"`])([^'"`]*)\1/g;
const OBJ_ROUTE_RE = /\bpath\s*:\s*(['"`])([^'"`\n]*)\1/g;
const ROUTER_FILE_RE = /\b(?:createBrowserRouter|createHashRouter|createMemoryRouter|createRoutesFromElements|useRoutes|RouteObject|RouteRecordRaw|createRouter|createRoute)\b/;
const FILE_ROUTE_RE = /\bcreateFileRoute\(\s*(['"`])([^'"`]+)\1/g;
const PY_ROUTE_RE = /^[ \t]*@[ \t]*[\w.]+\.(get|post|put|patch|delete|route|api_route|websocket)\s*\(\s*(?:path\s*=\s*|rule\s*=\s*)?[rf]?(['"])([^'"\n]*)\2([^\n]*)/gm;
const DJANGO_ROUTE_RE = /\b(?:re_)?path\(\s*r?(['"])([^'"\n]*)\1/g;
const GO_ROUTE_RE = /\.(HandleFunc|Handle|GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\s*\(\s*"((?:[A-Z]+ )?\/[^"]*)"/g;
const RB_ROUTE_RE = /^[ \t]*(get|post|put|patch|delete)[ \t]+['"](\/?[^'"\n]*)['"]/gm;
const RB_RESOURCES_RE = /^[ \t]*resources?[ \t]+:(\w+)/gm;
const EXPORTED_METHOD_RE = /\bexport\s+(?:async\s+)?(?:function\s*(?:\*\s*)?|const\s+|let\s+|var\s+)(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;
const EXPORT_LIST_RE = /\bexport\s*\{([^}]{0,2000})\}/g;

function exportedMethods(text) {
  const out = new Set();
  for (const m of text.matchAll(EXPORTED_METHOD_RE)) out.add(m[1]);
  for (const m of text.matchAll(EXPORT_LIST_RE)) {
    for (const part of m[1].split(',')) { const name = part.trim().split(/\s+as\s+/).pop().trim(); if (HTTP_METHODS.includes(name)) out.add(name); }
  }
  return HTTP_METHODS.filter((m) => out.has(m));
}

const cleanRoutePath = (p) => { const s = String(p).slice(0, 4096); const q = s.search(/[?#]/); return (q < 0 ? s : s.slice(0, q)).slice(0, 120) || '/'; };
function routeEntry(file, method, p, kind) {
  return { file, ...(method ? { method } : {}), ...(p != null ? { path: cleanRoutePath(p) } : {}), ...(kind ? { kind } : {}) };
}

/** Route definitions written in one app-code file (Express/Hono/Fastify, React Router, FastAPI/Flask, Django, Go, Rails). */
function routesInText(rel, fam, text) {
  const out = [];
  const add = (method, p, kind) => out.push(routeEntry(rel, method, p, kind));
  if (fam === 'js') {
    const serverFile = SERVER_IMPORT_RE.test(text);
    for (const m of text.matchAll(JS_ROUTE_RE)) {
      if (!STRONG_RECEIVER.test(m[1]) && !(serverFile && WEAK_RECEIVER.test(m[1]))) continue;
      add(m[2] === 'route' ? undefined : m[2].toUpperCase(), m[4]);
    }
    if (text.includes('<Route')) for (const m of text.matchAll(JSX_ROUTE_RE)) add(undefined, m[2], 'page');
    if (ROUTER_FILE_RE.test(text)) for (const m of text.matchAll(OBJ_ROUTE_RE)) add(undefined, m[2], 'page');
    for (const m of text.matchAll(FILE_ROUTE_RE)) add(undefined, m[2], 'page');
  } else if (fam === 'py') {
    for (const m of text.matchAll(PY_ROUTE_RE)) {
      let method = m[1] === 'websocket' ? 'WS' : m[1].endsWith('route') ? undefined : m[1].toUpperCase();
      if (!method) { const mm = /methods\s*=\s*[[(]\s*['"](\w+)/.exec(m[4]); if (mm) method = mm[1].toUpperCase(); }
      add(method, m[3]);
    }
    if (/(?:^|\/)urls\.py$/.test(rel)) for (const m of text.matchAll(DJANGO_ROUTE_RE)) add(undefined, `/${m[2].replace(/^\^|\$$/g, '')}`);
  } else if (fam === 'go') {
    for (const m of text.matchAll(GO_ROUTE_RE)) {
      const sp = /^([A-Z]+) (\/.*)$/.exec(m[2]);
      add(sp ? sp[1] : /^(?:get|post|put|patch|delete)$/i.test(m[1]) ? m[1].toUpperCase() : undefined, sp ? sp[2] : m[2]);
    }
  } else if (fam === 'rb') {
    for (const m of text.matchAll(RB_ROUTE_RE)) add(m[1].toUpperCase(), m[2].startsWith('/') ? m[2] : `/${m[2]}`);
    if (/(?:^|\/)config\/routes\.rb$/.test(rel)) for (const m of text.matchAll(RB_RESOURCES_RE)) add(undefined, `/${m[1]}`);
  }
  if (!out.length && ROUTE_CONTENT[fam] && ROUTE_CONTENT[fam].test(text)) out.push({ file: rel });
  return out;
}

const dropGroups = (parts) => parts.filter((s) => !/^\(.*\)$/.test(s));

/** Routes implied by file-system routing (Next.js app/pages, SvelteKit, Nuxt/Nitro). */
function fileRoutes(rel, { next, nuxt }, methodsOf) {
  const segs = rel.split('/');
  const base = segs[segs.length - 1];
  const withMethods = (p) => { const ms = methodsOf(rel); return ms.length ? ms.map((m) => routeEntry(rel, m, p)) : [routeEntry(rel, undefined, p)]; };
  const ai = segs.indexOf('app');
  const am = /^(route|page)\.(?:[mc]?[jt]sx?|mdx)$/.exec(base);
  if (ai >= 0 && am && (am[1] === 'route' || next)) {
    const parts = segs.slice(ai + 1, -1);
    if (parts.some((s) => s.startsWith('_') || s.startsWith('@'))) return [];
    const p = `/${dropGroups(parts).join('/')}`;
    return am[1] === 'page' ? [routeEntry(rel, undefined, p, 'page')] : withMethods(p);
  }
  const pi = segs.indexOf('pages');
  if (next && pi >= 0 && /\.(?:[mc]?[jt]sx?|mdx)$/.test(base) && !base.startsWith('_')) {
    const parts = [...segs.slice(pi + 1, -1), base.replace(/\.[^.]+$/, '')];
    if (parts[parts.length - 1] === 'index') parts.pop();
    return [routeEntry(rel, undefined, `/${parts.join('/')}`, parts[0] === 'api' ? undefined : 'page')];
  }
  const ri = segs.indexOf('routes');
  const sm = /^\+(server|page)\.(?:[jt]s|svelte)$/.exec(base);
  if (ri >= 0 && sm) {
    const p = `/${dropGroups(segs.slice(ri + 1, -1)).join('/')}`;
    return sm[1] === 'page' ? [routeEntry(rel, undefined, p, 'page')] : withMethods(p);
  }
  const si = segs.indexOf('server');
  if (nuxt && si >= 0 && (segs[si + 1] === 'api' || segs[si + 1] === 'routes') && /\.[mc]?[jt]s$/.test(base)) {
    let name = base.replace(/\.[mc]?[jt]s$/, '');
    let method;
    const mm = /^(.*)\.(get|post|put|patch|delete|head|options)$/i.exec(name);
    if (mm) { name = mm[1]; method = mm[2].toUpperCase(); }
    const parts = [...(segs[si + 1] === 'api' ? ['api'] : []), ...segs.slice(si + 2, -1), ...(name === 'index' ? [] : [name])];
    return [routeEntry(rel, method, `/${parts.join('/')}`)];
  }
  return [];
}

// ───────────────────────── env var names ─────────────────────────

const ENV_RES = [
  /\bprocess\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /\bprocess\.env\[\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]\s*\]/g,
  /\bimport\.meta\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /\bBun\.env\.([A-Za-z_][A-Za-z0-9_]*)/g,
  /\b(?:Deno|Bun)\.env\.get\(\s*['"`]([A-Za-z_]\w*)['"`]/g,
  /\bos\.environ\[\s*['"]([A-Za-z_]\w*)['"]\s*\]/g,
  /\bos\.(?:environ\.get|getenv)\(\s*['"]([A-Za-z_]\w*)['"]/g,
  /\bos\.(?:Getenv|LookupEnv)\(\s*"([A-Za-z_]\w*)"/g,
  /\bENV\s*(?:\[\s*|\.fetch\(\s*)['"]([A-Za-z_]\w*)['"]/g,
  /\benv::var(?:_os)?\(\s*"([A-Za-z_]\w*)"/g,
  /(?:^|[^.\w])getenv\(\s*['"]([A-Za-z_]\w*)['"]/g,
  /\$_ENV\[\s*['"]([A-Za-z_]\w*)['"]/g,
];
const ENV_DESTRUCT_RE = /\{([^{}]{1,600})\}\s*=\s*(?:process\.env|import\.meta\.env|Bun\.env)\b/g;
const ENV_IGNORE = new Set(['NODE_ENV', 'MODE', 'DEV', 'PROD', 'SSR', 'BASE_URL']);

function envNamesIn(text, into) {
  if (!/env|ENV|getenv/.test(text)) return;
  const add = (n) => { if (n && n.length <= 64 && !ENV_IGNORE.has(n)) into.add(n); };
  for (const re of ENV_RES) for (const m of text.matchAll(re)) add(m[1]);
  for (const m of text.matchAll(ENV_DESTRUCT_RE)) {
    for (const part of m[1].split(',')) { const n = /^\s*([A-Za-z_]\w*)/.exec(part); if (n && !part.trim().startsWith('...')) add(n[1]); }
  }
}

function hostServicesIn(text) {
  const out = new Set();
  if (!text.includes('.')) return out;
  const check = (host) => {
    const h = host.toLowerCase().replace(/\.$/, '');
    if (HOST_SKIP_RE.test(h)) return;
    for (const [name, re] of HOST_SERVICES) if (re.test(h)) { out.add(name); return; }
  };
  for (const m of text.matchAll(URL_HOST_RE)) check(m[1]);
  for (const m of text.matchAll(QUOTED_HOST_RE)) check(m[1]);
  return out;
}

// ───────────────────────── shared file access ─────────────────────────

function resolveRoot(repoDir) {
  if (!repoDir) throw new Error('repoDir is required');
  let rootAbs;
  try { rootAbs = fs.realpathSync(path.resolve(String(repoDir))); } catch { throw new Error(`cannot open ${repoDir}`); }
  if (!fs.statSync(rootAbs).isDirectory()) throw new Error(`not a directory: ${repoDir}`);
  return rootAbs;
}

async function listRepo(rootAbs, opts, skipped) {
  const maxFiles = opts.maxFiles ?? DEFAULT_MAX_FILES;
  let listed = null;
  let source = 'walk';
  if (!opts.noGit) { listed = await gitList(rootAbs); if (listed && listed.length) source = 'git'; else listed = null; }
  if (!listed) listed = walk(rootAbs, maxFiles + 1, skipped);
  listed = [...new Set(listed.map((p) => p.replace(/\\/g, '/').replace(/^\.\//, '')))]
    .filter((p) => p && !p.startsWith('/') && !p.split('/').includes('..'))
    .sort();
  const truncated = listed.length > maxFiles;
  if (truncated) listed = listed.slice(0, maxFiles);
  return { listed, source, truncated };
}

/** Reader confined to the repo: refuses paths whose directory resolves outside it, never follows a final symlink. */
function makeReader(rootAbs) {
  const dirOk = new Map();
  const insideRoot = (dirRel) => {
    let ok = dirOk.get(dirRel);
    if (ok === undefined) {
      try {
        const real = fs.realpathSync(dirRel ? path.join(rootAbs, dirRel) : rootAbs);
        ok = real === rootAbs || real.startsWith(rootAbs + path.sep);
      } catch { ok = false; }
      dirOk.set(dirRel, ok);
    }
    return ok;
  };
  const readFile = (rel) => (insideRoot(dirOf(rel)) ? readNoFollow(path.join(rootAbs, rel)) : { skip: 'symlink' });
  return { insideRoot, readFile };
}

/** Classify a repo-relative path by name only (no I/O). Order matters: ignored → sensitive → tooling → … */
function classify(rel) {
  const segs = rel.split('/');
  const dirs = segs.slice(0, -1);
  if (dirs.some(isIgnoredSeg)) return { cat: 'ignored' };
  if (isSensitivePath(rel)) return { cat: 'sensitive' };
  const ti = dirs.findIndex((s) => TOOLING_DIRS.has(s));
  if (ti >= 0) return { cat: 'tooling', toolDir: `${segs.slice(0, ti + 1).join('/')}/` };
  const base = segs[segs.length - 1];
  const lower = base.toLowerCase();
  const ext = extOf(lower);
  if (LOCKFILES.has(lower)) return { cat: 'lockfile' };
  if (BINARY_EXT.has(ext)) return { cat: 'binary' };
  if (GENERATED_FILE_RE.test(lower)) return { cat: /min\.|\.bundle\.|\.chunk\.|\.map$/.test(lower) ? 'minified' : 'generated' };
  const lang = langOf(base, ext);
  return { cat: lang ? 'code' : 'other', lang, ext, base, lower, isTest: TEST_RE.test(rel) };
}

/** Lines of a code file, or { skip } (binary content, minified, unreadable…). */
function measure(buf) {
  if (buf.subarray(0, 8000).indexOf(0) !== -1) return { skip: 'binary' };
  const lines = countBufLines(buf);
  if (buf.length > 4096 && buf.length / Math.max(lines, 1) > 300) return { skip: 'minified' };
  return { lines };
}

// ───────────────────────── main scan ─────────────────────────

/**
 * Scan a repository. Pure read-only. Options:
 *   maxFiles (default 50000) — cap on listed files; noGit — force the directory walk.
 */
export async function scan(repoDir, opts = {}) {
  const t0 = Date.now();
  const rootAbs = resolveRoot(repoDir);
  const skipped = { binary: 0, large: 0, lockfile: 0, minified: 0, generated: 0, symlink: 0, unreadable: 0, total: 0 };
  const { listed, source, truncated } = await listRepo(rootAbs, opts, skipped);
  const { insideRoot, readFile } = makeReader(rootAbs);

  const sensitive = new Set();
  const tooling = new Map(); // tool dir -> file count
  const allFiles = new Set(); // app-side paths (names only): not ignored, sensitive or tooling
  const scanDirs = new Set(['']); // every listed directory, for the sensitive-name pass
  const code = new Map(); // app code: rel -> { lang, lines, bytes }
  const tests = { files: 0, lines: 0 };
  const rawImports = new Map(); // rel -> { family, specs }
  const textRoutes = [];
  const methodsByFile = new Map();
  const envNames = new Set();
  const hostHits = []; // [service, file]
  const mentions = new Map(); // service -> Set(file)
  const manifestTexts = []; // the MAX_MANIFESTS shallowest manifests, kept sorted by (depth, path)
  const tsconfigTexts = [];
  const vercelTexts = [];
  const manifestOrder = (a, b) => depth(a.rel) - depth(b.rel) || (a.rel < b.rel ? -1 : 1);
  const keepManifest = (entry) => {
    const n = manifestTexts.length;
    if (n >= MAX_MANIFESTS && manifestOrder(entry, manifestTexts[n - 1]) > 0) return;
    let i = n;
    while (i > 0 && manifestOrder(entry, manifestTexts[i - 1]) < 0) i--;
    manifestTexts.splice(i, 0, entry);
    if (manifestTexts.length > MAX_MANIFESTS) manifestTexts.pop();
  };
  const textOf = (buf, max) => buf.subarray(0, max).toString('utf8');
  const docCandidates = [];
  let otherFiles = 0;
  const noteSkip = (why) => { if (why === 'notfile') return; if (why in skipped) skipped[why]++; else skipped.unreadable++; };

  const processCode = (rel, c, buf) => {
    const m = measure(buf);
    if (m.skip) { noteSkip(m.skip); return; }
    if (c.isTest) { tests.files++; tests.lines += m.lines; return; }
    code.set(rel, { lang: c.lang, lines: m.lines, bytes: buf.length });
    if (STYLE_LANGS.has(c.lang)) return;
    const text = buf.toString('utf8');
    const fam = familyOf(c.ext);
    if (fam) {
      const specs = extractImports(fam, text);
      if (specs.length) rawImports.set(rel, { family: fam, specs });
      textRoutes.push(...routesInText(rel, fam, text));
      if (/^(?:route|\+server)\.[mc]?[jt]sx?$/.test(c.lower)) methodsByFile.set(rel, exportedMethods(text));
    }
    envNamesIn(text, envNames);
    for (const name of hostServicesIn(text)) hostHits.push([name, rel]);
    for (const mm of text.matchAll(MENTION_RE)) {
      const svc = MENTION_SERVICES[mm[1]];
      if (!mentions.has(svc)) mentions.set(svc, new Set());
      mentions.get(svc).add(rel);
    }
  };

  for (const rel of listed) {
    const c = classify(rel);
    if (c.cat !== 'ignored') for (let d = dirOf(rel); d && !scanDirs.has(d); d = dirOf(d)) scanDirs.add(d);
    if (c.cat === 'ignored') { skipped.generated++; continue; }
    if (c.cat === 'sensitive') { sensitive.add(rel); continue; } // never read
    if (c.cat === 'tooling') { tooling.set(c.toolDir, (tooling.get(c.toolDir) || 0) + 1); continue; }
    allFiles.add(rel);
    if (c.cat !== 'code' && c.cat !== 'other') { skipped[c.cat]++; continue; }
    const inApp = !c.isTest;
    const mkind = inApp && depth(rel) <= 5 ? manifestKindOf(c.base) : null;
    const isTsconfig = inApp && /^[jt]sconfig(?:\.[\w-]+)?\.json$/.test(c.lower) && depth(rel) <= 5;
    const isVercel = inApp && c.lower === 'vercel.json' && depth(rel) <= 4;
    if (!c.lang && !mkind && !isTsconfig && !isVercel) {
      if (DOC_LANG_BY_EXT[c.ext] && inApp) docCandidates.push(rel);
      otherFiles++;
      continue;
    }
    const r = readFile(rel);
    if (r.skip) { noteSkip(r.skip); continue; }
    if (mkind) {
      const text = textOf(r.buf, MANIFEST_MAX_BYTES);
      if (c.lower !== 'setup.py' || /\b(?:setuptools|distutils)\b/.test(text)) keepManifest({ rel, kind: mkind, text });
    }
    if (isTsconfig && tsconfigTexts.length < MAX_TSCONFIGS) tsconfigTexts.push({ rel, text: textOf(r.buf, CONFIG_MAX_BYTES) });
    if (isVercel && vercelTexts.length < MAX_VERCEL_CONFIGS) vercelTexts.push({ rel, text: textOf(r.buf, CONFIG_MAX_BYTES) });
    if (c.lang) processCode(rel, c, r.buf); else otherFiles++;
  }

  // Docs-only repo: count prose/data files so `languages` is never empty.
  if (code.size === 0 && tests.files === 0) {
    for (const rel of docCandidates) {
      const r = readFile(rel);
      if (r.skip) { noteSkip(r.skip); continue; }
      const m = measure(r.buf);
      if (m.skip) { noteSkip(m.skip); continue; }
      code.set(rel, { lang: DOC_LANG_BY_EXT[extOf(P.basename(rel))], lines: m.lines, bytes: r.buf.length });
      otherFiles--;
    }
  }

  // Directory index of app-side files (names only).
  const dirSet = new Set(['']);
  const dirFiles = new Map(); // dir -> [basename]
  for (const rel of allFiles) {
    const d = dirOf(rel);
    if (!dirFiles.has(d)) dirFiles.set(d, []);
    dirFiles.get(d).push(rel.slice(d ? d.length + 1 : 0));
    for (let x = d; x && !dirSet.has(x); x = dirOf(x)) dirSet.add(x);
  }

  // git hides ignored files (e.g. .env): list sensitive names next to listed files without reading them.
  if (source === 'git') {
    let n = 0;
    for (const d of [...scanDirs].sort()) {
      if (++n > 5000) break;
      if (!insideRoot(d)) continue;
      let entries;
      try { entries = fs.readdirSync(d ? path.join(rootAbs, d) : rootAbs, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        if (e.isDirectory()) continue;
        const rel = joinRel(d, e.name);
        if (isSensitivePath(rel)) sensitive.add(rel);
      }
    }
  }

  // ── manifests ──
  const manifests = manifestTexts.map((m) => parseManifest(m.rel, m.kind, m.text));

  // ── services (evidence order: manifests → imports → API hosts → platform configs → env names → mentions) ──
  const services = new Map();
  const addService = (name, evidence, weight) => {
    let s = services.get(name);
    if (!s) services.set(name, (s = { name, evidence: [], uses: 0, _w: 0, _best: 0 }));
    s.uses++; s._w += weight; s._best = Math.max(s._best, weight);
    if (s.evidence.length < 3 && !s.evidence.includes(evidence)) s.evidence.push(evidence);
  };
  for (const m of manifests) for (const d of m.deps) for (const name of matchTable(SERVICES, d)) addService(name, `${m.file}: ${d}`, 3);

  // ── resolution context ──
  const codeFiles = new Set(code.keys());
  const pkgDirs = manifests.filter((m) => m.kind === 'npm').map((m) => dirOf(m.file)).sort((a, b) => b.length - a.length);
  const nearest = (dirs, file) => dirs.find((d) => d === '' || file === d || file.startsWith(d + '/'));

  // tsconfig / jsconfig paths + baseUrl (+ one level of relative `extends`); package.json "imports".
  const aliasConfigs = [];
  const tsByRel = new Map(tsconfigTexts.map((t) => [t.rel, parseJsonLoose(t.text)]));
  for (const [rel, j] of tsByRel) {
    if (!j || typeof j !== 'object') continue;
    let co = (j.compilerOptions && typeof j.compilerOptions === 'object') ? j.compilerOptions : {};
    let coDir = dirOf(rel);
    if ((!co.paths && !co.baseUrl) && typeof j.extends === 'string' && j.extends.startsWith('.')) {
      const parentRel = normRel(dirOf(rel), j.extends.endsWith('.json') ? j.extends : `${j.extends}.json`);
      const parent = parentRel != null ? tsByRel.get(parentRel) : null;
      if (parent && parent.compilerOptions) { co = parent.compilerOptions; coDir = dirOf(parentRel); }
    }
    const baseDir = typeof co.baseUrl === 'string' ? normRel(coDir, co.baseUrl) : null;
    const paths = co.paths && typeof co.paths === 'object' ? Object.entries(co.paths).filter(([, v]) => Array.isArray(v)) : [];
    if (!paths.length && baseDir == null) continue;
    aliasConfigs.push({ dir: dirOf(rel), baseDir, pathsBase: baseDir ?? coDir, paths });
  }
  for (const m of manifests) {
    const imp = m.pkg && m.pkg.imports;
    if (!imp || typeof imp !== 'object') continue;
    const paths = [];
    for (const [k, v] of Object.entries(imp)) {
      const t = typeof v === 'string' ? v : (v && typeof v === 'object' && (v.import || v.default || v.node || v.require)) || null;
      if (typeof t === 'string') paths.push([k, [t]]);
    }
    if (paths.length) aliasConfigs.push({ dir: dirOf(m.file), baseDir: null, pathsBase: dirOf(m.file), paths });
  }
  aliasConfigs.sort((a, b) => b.dir.length - a.dir.length);

  const workspaces = manifests.filter((m) => m.kind === 'npm' && m.name && m.pkg)
    .map((m) => ({ name: m.name, dir: dirOf(m.file), pkg: m.pkg }))
    .sort((a, b) => b.name.length - a.name.length);

  const resolveJsPath = (p) => {
    if (p == null) return null;
    if (codeFiles.has(p)) return p;
    const m = /\.([mc]?)js(x?)$/.exec(p);
    if (m) {
      const stem = p.slice(0, -m[0].length);
      for (const e of [`.${m[1]}ts`, '.tsx', '.ts']) if (codeFiles.has(stem + e)) return stem + e;
    }
    for (const e of JS_RESOLVE_EXTS) if (codeFiles.has(p + e)) return p + e;
    for (const e of JS_RESOLVE_EXTS) { const q = joinRel(p, `index${e}`); if (codeFiles.has(q)) return q; }
    return null;
  };
  const matchPattern = (pattern, spec) => {
    const star = pattern.indexOf('*');
    if (star < 0) return pattern === spec ? '' : null;
    const pre = pattern.slice(0, star); const suf = pattern.slice(star + 1);
    if (spec.length >= pre.length + suf.length && spec.startsWith(pre) && spec.endsWith(suf)) return spec.slice(pre.length, spec.length - suf.length);
    return null;
  };
  const resolveJs = (from, spec) => {
    spec = spec.replace(/[?#].*$/, '');
    if (!spec) return { internal: null };
    if (spec.startsWith('.')) return { internal: resolveJsPath(normRel(dirOf(from), spec)) };
    if (spec.startsWith('/')) return { internal: resolveJsPath(normRel(nearest(pkgDirs, from) ?? '', spec.slice(1))) };
    for (const cfg of aliasConfigs) {
      if (cfg.dir && !from.startsWith(cfg.dir + '/')) continue;
      const hits = cfg.paths.map(([pat, targets]) => [pat, targets, matchPattern(pat, spec)]).filter((h) => h[2] != null)
        .sort((a, b) => b[0].indexOf('*') - a[0].indexOf('*'));
      for (const [, targets, star] of hits) {
        for (const t of targets) { if (typeof t !== 'string') continue; const r = resolveJsPath(normRel(cfg.pathsBase, t.replace('*', star))); if (r) return { internal: r }; }
      }
      if (cfg.baseDir != null) { const r = resolveJsPath(normRel(cfg.baseDir, spec)); if (r) return { internal: r }; }
    }
    const alias = /^(?:@|~|#|\$lib)\/(.*)$/.exec(spec);
    if (alias) {
      const pkg = nearest(pkgDirs, from) ?? '';
      const rest = spec.startsWith('$lib/') ? `lib/${alias[1]}` : alias[1];
      for (const b of [joinRel(pkg, 'src'), pkg, 'src', '']) { const r = resolveJsPath(normRel(b, rest)); if (r) return { internal: r }; }
      return { internal: null };
    }
    for (const w of workspaces) {
      if (spec !== w.name && !spec.startsWith(w.name + '/')) continue;
      const sub = spec.slice(w.name.length + 1);
      const cands = sub ? [sub, `src/${sub}`] : [w.pkg.source, w.pkg.module, w.pkg.main, 'src/index', 'index'].filter((x) => typeof x === 'string');
      for (const c of cands) { const r = resolveJsPath(normRel(w.dir, c)); if (r) return { internal: r }; }
      return { internal: null };
    }
    const name = bareName(spec);
    if (!name || spec.startsWith('node:') || NODE_BUILTINS.has(name)) return { internal: null };
    return { internal: null, external: name };
  };

  const pyRoots = ['', 'src', ...manifests.filter((m) => m.kind === 'python').flatMap((m) => [dirOf(m.file), joinRel(dirOf(m.file), 'src')])];
  const pyFile = (p) => {
    if (p == null) return null;
    if (p && codeFiles.has(`${p}.py`)) return `${p}.py`;
    const init = joinRel(p, '__init__.py');
    return codeFiles.has(init) ? init : null;
  };
  const resolvePy = (from, { mod, names }) => {
    const dots = /^\.*/.exec(mod)[0].length;
    const parts = mod.slice(dots).split('.').filter(Boolean);
    let bases;
    if (dots) {
      let b = dirOf(from);
      for (let i = 1; i < dots; i++) b = dirOf(b);
      bases = [b];
    } else {
      const anc = [];
      for (let d = dirOf(from); d; d = dirOf(d)) anc.unshift(d);
      bases = [...new Set([...pyRoots, ...anc])];
    }
    for (const b of bases) {
      const modPath = normRel(b, parts.join('/'));
      if (modPath == null) continue;
      const found = [];
      let allSub = names.length > 0;
      for (const n of names) { const f = pyFile(joinRel(modPath, n)); if (f) found.push(f); else allSub = false; }
      if (!allSub && parts.length) { const f = pyFile(modPath); if (f) found.push(f); }
      if (!parts.length && !found.length) { const f = pyFile(modPath); if (f) found.push(f); }
      if (found.length) return { internal: found };
    }
    return { internal: [], external: dots ? null : mod };
  };

  const goMods = manifests.filter((m) => m.kind === 'go' && m.module).map((m) => ({ mod: m.module, dir: dirOf(m.file) }))
    .sort((a, b) => b.mod.length - a.mod.length);
  const goDirs = new Set([...codeFiles].filter((f) => f.endsWith('.go')).map(dirOf));
  const resolveGo = (spec) => {
    for (const g of goMods) {
      if (spec !== g.mod && !spec.startsWith(g.mod + '/')) continue;
      const d = normRel(g.dir, spec.slice(g.mod.length + 1));
      return { internal: d != null && goDirs.has(d) ? `${d}/` : null };
    }
    return { internal: null, external: spec.includes('.') ? spec : null }; // stdlib paths have no dot
  };
  const resolveRb = (from, { rel, spec }) => {
    const tries = rel ? [normRel(dirOf(from), spec)] : [normRel('lib', spec), normRel('', spec)];
    for (const t of tries) { if (t == null) continue; for (const c of [t, `${t}.rb`]) if (codeFiles.has(c)) return { internal: c }; }
    return { internal: null, external: rel ? null : spec.split('/')[0] };
  };

  // ── edges (app code only) ──
  const edgeSet = new Set();
  const edgesAll = [];
  const addEdge = (from, to) => {
    if (!to || to === from) return;
    const k = `${from}\0${to}`;
    if (edgeSet.has(k)) return;
    edgeSet.add(k); edgesAll.push({ from, to });
  };
  const extSeen = new Set();
  const noteExternal = (from, name) => {
    if (!name) return;
    const k = `${from}\0${name}`; if (extSeen.has(k)) return; extSeen.add(k);
    const cands = [name];
    if (name.includes('.') && !name.includes('/')) cands.push(name.split('.')[0]); // python dotted → top-level
    const hit = new Set(cands.flatMap((c) => matchTable(SERVICES, c)));
    for (const s of hit) addService(s, `${from} imports ${name}`, 2);
  };
  for (const [from, { family, specs }] of [...rawImports].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    for (const s of specs) {
      if (family === 'js') { const r = resolveJs(from, s); addEdge(from, r.internal); noteExternal(from, r.external); }
      else if (family === 'py') { const r = resolvePy(from, s); for (const t of r.internal) addEdge(from, t); noteExternal(from, r.external); }
      else if (family === 'go') { const r = resolveGo(s); addEdge(from, r.internal); noteExternal(from, r.external); }
      else if (family === 'rb') { const r = resolveRb(from, s); addEdge(from, r.internal); noteExternal(from, r.external); }
    }
  }

  // ── more service evidence ──
  const hostSeen = new Set();
  for (const [name, file] of hostHits) {
    const k = `${name}\0${file}`; if (hostSeen.has(k)) continue; hostSeen.add(k);
    addService(name, `${file} calls ${name}`, 2);
  }
  for (const rel of [...allFiles].sort()) {
    if (depth(rel) > 3) continue;
    const lower = rel.toLowerCase();
    for (const [name, re] of CONFIG_SERVICES) if (re.test(lower) || re.test(P.basename(lower))) addService(name, `${rel} (platform config)`, 3);
  }
  const cronRoutes = [];
  for (const { rel, text } of vercelTexts) {
    const j = parseJsonLoose(text);
    const crons = j && Array.isArray(j.crons) ? j.crons.filter((c) => c && typeof c.path === 'string') : [];
    if (!crons.length) continue;
    addService('Vercel Cron', `${rel}: ${crons.length} cron job${crons.length === 1 ? '' : 's'} (${crons.slice(0, 3).map((c) => cleanRoutePath(c.path)).join(', ')})`, 3);
    for (const c of crons.slice(0, 20)) cronRoutes.push(routeEntry(rel, 'CRON', c.path));
  }
  const envVarNames = [...envNames].sort();
  for (const n of envVarNames) {
    const bare = n.replace(ENV_PUBLIC_PREFIX_RE, '');
    for (const [name, re] of ENV_PREFIX_SERVICES) if (re.test(bare)) { addService(name, `env ${n}`, 1); break; }
  }
  for (const [name, files] of [...mentions].sort((a, b) => cmp(a[0], b[0]))) {
    if (services.has(name) || files.size < 2) continue;
    const list = [...files].sort();
    addService(name, `mentioned in ${list.slice(0, 3).join(', ')}${list.length > 3 ? ` (+${list.length - 3} more)` : ''}`, 0.5);
  }

  // ── imports summary ──
  const dirKey = (p) => {
    const segs = p.endsWith('/') ? p.slice(0, -1).split('/') : p.split('/').slice(0, -1);
    return segs.length ? `${segs.slice(0, 2).join('/')}/` : '(root)';
  };
  const indeg = new Map();
  for (const e of edgesAll) indeg.set(e.to, (indeg.get(e.to) || 0) + 1);
  const dirAgg = new Map();
  for (const e of edgesAll) {
    const a = dirKey(e.from); const b = dirKey(e.to);
    if (a === b) continue;
    const k = `${a}\0${b}`; dirAgg.set(k, (dirAgg.get(k) || 0) + 1);
  }
  const hubs = [...indeg].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).slice(0, CAP.hubs).map(([p, n]) => ({ path: p, importedBy: n }));
  const hubSet = new Set(hubs.map((h) => h.path));
  // Keep the most telling edges within a count cap and a byte budget: edges touching hubs, then cross-directory
  // edges, then edges into the most-imported files.
  const score = (e) => (hubSet.has(e.to) || hubSet.has(e.from) ? 2 : 0) + (dirKey(e.from) !== dirKey(e.to) ? 1 : 0);
  const ranked = edgesAll.map((e) => ({ e, s: score(e), d: indeg.get(e.to) || 0 }))
    .sort((x, y) => y.s - x.s || y.d - x.d || cmp(x.e.from, y.e.from) || cmp(x.e.to, y.e.to));
  let edges = [];
  let edgeBytes = 0;
  for (const { e } of ranked) {
    const b = e.from.length + e.to.length + 26;
    if (edges.length >= CAP.edges || edgeBytes + b > EDGE_BYTE_BUDGET) break;
    edges.push(e); edgeBytes += b;
  }
  edges = edges.sort((x, y) => cmp(x.from, y.from) || cmp(x.to, y.to));
  const dirEdges = [...dirAgg].map(([k, count]) => { const [from, to] = k.split('\0'); return { from, to, count }; })
    .sort((x, y) => y.count - x.count || cmp(x.from, y.from) || cmp(x.to, y.to)).slice(0, CAP.dirEdges);

  // ── routes ──
  const fwDirs = (fw) => manifests.filter((m) => m.frameworks.includes(fw)).map((m) => dirOf(m.file));
  const nextDirs = fwDirs('Next.js'); const nuxtDirs = fwDirs('Nuxt');
  const routeList = [...textRoutes];
  for (const rel of [...codeFiles].sort()) {
    const near = nearest(pkgDirs, rel);
    const ctx = { next: near != null && nextDirs.includes(near), nuxt: near != null && nuxtDirs.includes(near) };
    routeList.push(...fileRoutes(rel, ctx, (f) => methodsByFile.get(f) || []));
  }
  routeList.push(...cronRoutes);
  const routeSeen = new Set();
  const routes = routeList.filter((r) => { const k = `${r.file}\0${r.method || ''}\0${r.path || ''}\0${r.kind || ''}`; if (routeSeen.has(k)) return false; routeSeen.add(k); return true; })
    .sort((a, b) => Number(a.kind === 'page') - Number(b.kind === 'page') || cmp(a.file, b.file) || cmp(a.path || '', b.path || '') || cmp(a.method || '', b.method || ''))
    .slice(0, CAP.routes);

  // ── entry points & config files ──
  const entry = [];
  const addEntry = (p) => { if (p != null && !entry.includes(p)) entry.push(p); };
  const NOT_ENTRY_LANGS = new Set(['CSS', 'SCSS', 'Less', 'Stylus', 'SQL', 'MDX', 'GraphQL', 'Prisma', 'Protocol Buffers']);
  const isEntryFile = (name) => { const l = LANG_BY_EXT[extOf(name)]; return !!l && !NOT_ENTRY_LANGS.has(l); };
  const STEMS = ['src/main', 'src/index', 'index', 'main', 'src/App', 'App', 'src/app', 'app', 'server', 'src/server', 'server/index',
    'server/main', 'server/dev', 'server/app', 'server/server', 'api/index', 'middleware', 'src/middleware', 'cli', 'src/cli', 'electron/main'];
  const EXACT = ['main.py', 'app.py', 'manage.py', 'wsgi.py', 'asgi.py', '__main__.py', 'src/main.rs', 'src/lib.rs', 'main.go', 'lib/main.dart', 'config.ru'];
  const CONFIG_EXACT = ['Dockerfile', 'docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml', 'vercel.json', 'netlify.toml',
    'fly.toml', 'Procfile', 'render.yaml', 'railway.json', 'railway.toml', 'wrangler.toml', 'wrangler.json', 'wrangler.jsonc', 'serverless.yml',
    'firebase.json', 'app.json', 'supabase/config.toml', 'tsconfig.json', 'jsconfig.json', 'pyproject.toml', 'go.mod', 'Cargo.toml'];
  const NOISY_CONFIG_RE = /^(?:eslint|prettier|stylelint|commitlint|lint-staged|postcss|babel|\.?eslintrc|knip|cspell)\b/i;
  const configs = [];
  const addConfig = (p) => { if (!configs.includes(p)) configs.push(p); };
  const bases = ['', ...new Set(manifests.map((m) => dirOf(m.file)).filter(Boolean))].slice(0, 20);
  for (const m of manifests) {
    if (!m.pkg) continue;
    const d = dirOf(m.file);
    const bin = m.pkg.bin;
    const cands = [m.pkg.main, m.pkg.module, ...(typeof bin === 'string' ? [bin] : bin && typeof bin === 'object' ? Object.values(bin) : [])];
    for (const c of cands) {
      if (typeof c !== 'string') continue;
      const n = normRel(d, c);
      if (n != null && codeFiles.has(n)) addEntry(n); else { const r = resolveJsPath(n); if (r) addEntry(r); }
    }
    if (m.frameworks.includes('Next.js')) {
      for (const sub of ['app', 'src/app', 'pages', 'src/pages']) { const x = joinRel(d, sub); if (dirSet.has(x)) addEntry(`${x}/`); }
    }
  }
  for (const b of bases) {
    for (const stem of STEMS) {
      const full = joinRel(b, stem);
      const dir = dirOf(full); const name = full.slice(dir ? dir.length + 1 : 0);
      for (const f of (dirFiles.get(dir) || []).filter((f) => f.startsWith(`${name}.`) && f.indexOf('.', name.length + 1) === -1 && isEntryFile(f)).sort()) {
        addEntry(joinRel(dir, f));
      }
    }
    for (const x of EXACT) { const p = joinRel(b, x); if (allFiles.has(p)) addEntry(p); }
    for (const x of CONFIG_EXACT) { const p = joinRel(b, x); if (allFiles.has(p)) addConfig(p); }
    for (const f of (dirFiles.get(b) || []).filter((f) => /^[\w.-]+\.config\.[a-z]+$/i.test(f) && !NOISY_CONFIG_RE.test(f)).sort()) addConfig(joinRel(b, f));
  }
  for (const rel of [...codeFiles].filter((f) => /(?:^|\/)cmd\/[^/]+\/main\.go$/.test(f)).sort().slice(0, 10)) addEntry(rel);
  const entryPoints = entry.filter((p) => !configs.includes(p)).slice(0, CAP.entryPoints);

  // ── stats (app code only) ──
  let totalLines = 0;
  const langAgg = new Map();
  const treeAgg = new Map();
  for (const [rel, { lang, lines }] of code) {
    totalLines += lines;
    const l = langAgg.get(lang) || { name: lang, files: 0, lines: 0 };
    l.files++; l.lines += lines; langAgg.set(lang, l);
    const segs = rel.split('/');
    for (let dpt = 1; dpt <= 2 && dpt < segs.length; dpt++) {
      const k = `${segs.slice(0, dpt).join('/')}/`;
      const t = treeAgg.get(k) || { path: k, files: 0, lines: 0 };
      t.files++; t.lines += lines; treeAgg.set(k, t);
    }
  }
  const round2 = (x) => Math.round(x * 100) / 100;
  const languages = [...langAgg.values()].sort((a, b) => b.lines - a.lines || b.files - a.files || cmp(a.name, b.name))
    .slice(0, CAP.languages).map((l) => ({ ...l, share: totalLines ? round2(l.lines / totalLines) : 0 }));
  const tree = [...treeAgg.values()].sort((a, b) => b.lines - a.lines || cmp(a.path, b.path)).slice(0, CAP.tree)
    .sort((a, b) => cmp(a.path, b.path));
  // Largest files, with identical copies (same name, lines and size) folded into one entry.
  const largestFiles = [];
  const bySig = new Map();
  for (const [p, info] of [...code].sort((a, b) => b[1].lines - a[1].lines || cmp(a[0], b[0]))) {
    const sig = `${P.basename(p)}\0${info.lines}\0${info.bytes}`;
    const prev = bySig.get(sig);
    if (prev) { prev.copies = (prev.copies || 1) + 1; continue; }
    if (largestFiles.length >= CAP.largest) continue;
    const e = { path: p, lines: info.lines };
    bySig.set(sig, e); largestFiles.push(e);
  }

  skipped.total = Object.entries(skipped).filter(([k]) => k !== 'total').reduce((s, [, v]) => s + v, 0);

  const result = {
    version: 1,
    root: path.basename(rootAbs),
    generatedAt: new Date().toISOString(),
    source,
    totals: { files: code.size, lines: totalLines, testFiles: tests.files, testLines: tests.lines, otherFiles },
    languages,
    tree,
    tooling: [...tooling].map(([p, files]) => ({ path: p, files })).sort((a, b) => b.files - a.files || cmp(a.path, b.path)).slice(0, CAP.tooling),
    manifests: manifests.slice(0, CAP.manifests).map((m, i) => ({
      file: m.file, kind: m.kind, ...(m.name ? { name: m.name } : {}), frameworks: m.frameworks,
      ...(m.workspaces ? { workspaces: true } : {}),
      ...(m.scripts && i < CAP.manifestsWithScripts ? { scripts: Object.fromEntries(Object.entries(m.scripts).slice(0, CAP.scripts)) } : {}),
    })),
    // kind: 'service' (something outside the app it talks to) | 'library' (runs in-process).
    // confidence: high = dependency/import/API host/platform config; medium = only an env var name; low = only mentioned.
    services: [...services.values()]
      .map((s) => ({ ...s, kind: LIBRARIES.has(s.name) ? 'library' : 'service', _c: s._best >= 2 ? 3 : s._best >= 1 ? 2 : 1 }))
      .sort((a, b) => cmp(b.kind, a.kind) || b._c - a._c || b._w - a._w || cmp(a.name, b.name)).slice(0, CAP.services)
      .map(({ name, kind, _c, evidence, uses }) => ({ name, kind, confidence: ['', 'low', 'medium', 'high'][_c], uses, evidence })),
    envVarNames: envVarNames.slice(0, CAP.envVarNames),
    entryPoints,
    configs: configs.slice(0, CAP.configs),
    routes,
    largestFiles,
    imports: { total: edgesAll.length, edges, dirEdges, hubs },
    sensitive: [...sensitive].sort().slice(0, CAP.sensitive),
    skipped,
    durationMs: Date.now() - t0,
  };
  if (truncated) result.truncated = true;
  return result;
}

/**
 * Line counts for repo-relative paths, with the same ignore / sensitive / tooling / binary rules as scan().
 * A file path → its lines (0 if it is not countable code). A directory path (trailing "/" optional) → the sum
 * over the app-code files under it (tests and tooling excluded). Absolute paths or paths with ".." → 0.
 *   countLines(repoDir, ['src/lib/db.ts', 'components/']) → { 'src/lib/db.ts': 120, 'components/': 3400 }
 */
export async function countLines(repoDir, paths, opts = {}) {
  const rootAbs = resolveRoot(repoDir);
  const out = {};
  const wanted = [];
  for (const p of Array.isArray(paths) ? paths : []) {
    if (typeof p !== 'string') continue;
    out[p] = 0;
    const q = p.replace(/\\/g, '/').replace(/^\.\//, '');
    if (/^(?:\/|~|[A-Za-z]:\/)/.test(q) || q.split('/').includes('..')) continue;
    wanted.push([p, q.replace(/\/+$/, ''), q.endsWith('/')]);
  }
  if (!wanted.length) return out;
  const { listed } = await listRepo(rootAbs, opts, { symlink: 0 });
  const listedSet = new Set(listed);
  const { readFile } = makeReader(rootAbs);
  const cache = new Map();
  const linesOf = (rel, explicit) => {
    const c = classify(rel);
    if (c.cat !== 'code' || (c.isTest && !explicit)) return 0;
    if (!cache.has(rel)) {
      const r = readFile(rel);
      const m = r.skip ? r : measure(r.buf);
      cache.set(rel, m.skip ? 0 : m.lines);
    }
    return cache.get(rel);
  };
  for (const [key, rel, isDir] of wanted) {
    if (!isDir && rel && listedSet.has(rel)) { out[key] = linesOf(rel, true); continue; }
    const prefix = rel ? `${rel}/` : '';
    let sum = 0;
    for (const f of listed) if (f.startsWith(prefix)) sum += linesOf(f, false);
    out[key] = sum;
  }
  return out;
}

/** JSON with small objects/arrays kept on one line — compact but still readable. */
export function formatJson(value, indent = '') {
  const flat = JSON.stringify(value);
  if (flat === undefined) return 'null';
  if (value === null || typeof value !== 'object' || flat.length <= 110) return flat;
  const next = `${indent}  `;
  if (Array.isArray(value)) return `[\n${value.map((v) => next + formatJson(v, next)).join(',\n')}\n${indent}]`;
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  return `{\n${entries.map(([k, v]) => `${next}${JSON.stringify(k)}: ${formatJson(v, next)}`).join(',\n')}\n${indent}}`;
}

// ───────────────────────── CLI ─────────────────────────

const USAGE = 'usage: node scripts/scan.mjs <repoDir> [--out <file>]';

/**
 * Write `data` to `file` without ever writing through a symlink. The writes use lib/safe-write.mjs (a temp file
 * created with O_EXCL|O_NOFOLLOW, then renamed over the target); on top of that, this refuses:
 *   - a symlinked folder anywhere between the scanned repo and the file (a cloned repo can ship
 *     `.show-my-code -> ~/somewhere`). Whether a part of the path is in the repo is decided on disk, not by how
 *     the path is spelled: it counts when its real path is the repo's real path or below it, or when it is the
 *     repo folder itself (same device and inode). A different letter case on a case-insensitive disk, or a
 *     symlinked alias of the repo, cannot skip the check. Folders above the repo may be symlinks
 *     (macOS /tmp -> /private/tmp, a user's own alias);
 *   - a symlinked (or non-folder) output folder, wherever it is (ensureOutDir);
 *   - an output file that is a symlink or anything but a regular file.
 */
function writeOutSafely(file, data, repoDir) {
  const abs = path.resolve(file);
  const dir = path.dirname(abs);
  const repoReal = realOrNull(path.resolve(repoDir));
  if (repoReal) {
    let repoSt = null;
    try { repoSt = fs.statSync(repoReal, { bigint: true }); } catch { /* compare real paths only */ }
    const sameAsRepo = (p) => {
      if (!repoSt || !repoSt.ino) return false;
      try { const st = fs.statSync(p, { bigint: true }); return st.ino === repoSt.ino && st.dev === repoSt.dev; } catch { return false; }
    };
    const inRepo = (p) => {
      const real = realOrNull(p);
      if (!real) return false;
      if (isSameOrInside(real, repoReal)) return true;
      for (let cur = real; ; cur = path.dirname(cur)) {
        if (sameAsRepo(cur)) return true;
        if (path.dirname(cur) === cur) return false;
      }
    };
    let cur = path.parse(dir).root;
    let entry = inRepo(cur) ? cur : null; // the first part of the path that is in the repo
    for (const seg of path.relative(cur, dir).split(path.sep).filter(Boolean)) {
      cur = path.join(cur, seg);
      let st;
      try { st = fs.lstatSync(cur); } catch { break; } // the rest does not exist yet: it is created as real folders
      if (entry) {
        if (st.isSymbolicLink()) throw new Error(`refusing to write ${file}: ${path.relative(entry, cur)} inside the repo is a symlink`);
      } else if (inRepo(cur)) entry = cur;
    }
  }
  ensureOutDir(dir);
  let st = null;
  try { st = fs.lstatSync(abs); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (st && st.isSymbolicLink()) throw new Error(`refusing to write ${file}: it is a symlink`);
  if (st && !st.isFile()) throw new Error(`refusing to write ${file}: it is not a regular file`);
  writeFileSafe(abs, data);
}

async function main(argv) {
  let dir = null; let out = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' || a === '-o') { out = argv[++i]; if (!out) { console.error(USAGE); return 2; } }
    else if (a.startsWith('--out=')) out = a.slice(6);
    else if (a === '-h' || a === '--help') { console.log(USAGE); return 0; }
    else if (a.startsWith('-')) { console.error(`scan: unknown option ${a}\n${USAGE}`); return 2; }
    else if (!dir) dir = a;
    else { console.error(`scan: unexpected argument ${a}\n${USAGE}`); return 2; }
  }
  if (!dir) { console.error(USAGE); return 2; }
  let result;
  try { result = await scan(dir); } catch (e) { console.error(`scan: ${e && e.message ? e.message : e}`); return 1; }
  const json = `${formatJson(result)}\n`;
  if (out) {
    try { writeOutSafely(out, json, dir); } catch (e) { console.error(`scan: ${e && e.message ? e.message : e}`); return 1; }
    console.error(`scan: ${result.totals.files} app files / ${result.totals.lines} lines (+${result.totals.testFiles} test files), `
      + `${result.services.length} services, ${result.routes.length} routes, ${result.imports.total} import edges, `
      + `${result.sensitive.length} sensitive (not read), ${Buffer.byteLength(json)} bytes in ${result.durationMs} ms → ${out}`);
  } else {
    process.stdout.write(json);
  }
  return 0;
}

const isMain = (() => { try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
