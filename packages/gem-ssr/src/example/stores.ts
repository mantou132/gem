import { createStore } from '@mantou/gem';

// Without using `swc-plugin-gem`, manually specifying key
export const headerStore = createStore({ title: 'Header' }, 'header');
