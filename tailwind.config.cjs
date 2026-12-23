/** @type {import('tailwindcss').Config} */
const c = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // Semantic tokens: values live in src/index.css and flip with the theme.
      colors: Object.fromEntries(
        ['win', 'bg', 'card', 'hover', 'sel', 'line', 'line2', 'fg', 'mute', 'accent', 'fill', 'onfill', 'tint', 'ok', 'okbg', 'warn', 'warnbg', 'bad', 'badbg'].map((n) => [n, c(n)])
      ),
      fontFamily: {
        sans: ['"Segoe UI Variable Text"', '"Segoe UI"', '"Microsoft YaHei UI"', 'system-ui', 'sans-serif']
      }
    }
  },
  plugins: []
};
