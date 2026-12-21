/** @type {import('tailwindcss').Config} */
const c = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // Semantic tokens: values live in src/index.css and flip with the theme.
      colors: {
        bg: c('bg'),
        card: c('card'),
        sel: c('sel'),
        hover: c('hover'),
        line: c('line'),
        line2: c('line2'),
        fg: c('fg'),
        mute: c('mute'),
        accent: c('accent'),
        onaccent: c('onaccent'),
        ok: c('ok'),
        okbg: c('okbg'),
        warn: c('warn'),
        warnbg: c('warnbg'),
        track: c('track')
      },
      boxShadow: {
        pop: 'var(--shadow-pop)',
        bar: 'var(--shadow-bar)'
      },
      fontFamily: {
        sans: ['"Segoe UI Variable Text"', '"Segoe UI"', '"Microsoft YaHei UI"', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Mono"', 'Consolas', '"Microsoft YaHei UI"', 'monospace']
      }
    }
  },
  plugins: []
};
