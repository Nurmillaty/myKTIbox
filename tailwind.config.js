/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ivory: '#f7f3eb',
        paper: '#fdfbf7',
        warm: '#e4dacb',
        coffee: { DEFAULT: '#6f4e37', dark: '#4e3626', light: '#efe8dc' },
        ink: { DEFAULT: '#1c1917', muted: '#6b5d52' },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        serif: ['"Times New Roman"', 'Tinos', 'Times', 'serif'],
      },
    },
  },
  plugins: [],
};
