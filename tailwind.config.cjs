/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0b0b0a',
        paper: '#f4f1ea',
        dim: '#8e8b82',
        lime: '#c8ff3a',
        ember: '#ff6a3d',
        rule: '#2a2a27',
        raised: '#151513'
      },
      fontFamily: {
        sans: ['"Segoe UI Variable Text"', '"Segoe UI"', '"Microsoft YaHei UI"', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Mono"', 'Consolas', '"Microsoft YaHei UI"', 'monospace']
      }
    }
  },
  plugins: []
};
