import { createClient } from '@supabase/supabase-js';

export const db = createClient('https://example.invalid', 'anon');
