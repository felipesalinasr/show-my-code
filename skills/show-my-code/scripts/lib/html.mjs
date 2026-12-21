// Helpers for inlining data and code into the generated, self-contained HTML pages.

/** JSON that is safe inside <script type="application/json">: no `<`, `>`, `&`, U+2028/9 survive. */
export function jsonForHtml(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** Refuse code that could close its own inline <script>/<style> element. */
export function assertInlineSafe(code, what) {
  if (/<\/script/i.test(code) || /<!--/.test(code) || /<\/style/i.test(code)) {
    throw new Error(`${what} contains a sequence that cannot be inlined into HTML (</script, </style or <!--)`);
  }
}
