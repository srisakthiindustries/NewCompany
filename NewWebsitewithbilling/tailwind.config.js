/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./pages/**/*.{js,jsx}",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        steel: {
          50: '#f8fafc',
          100: '#f1f5f9',
          200: '#e2e8f0',
          300: '#cbd5e1',
          400: '#94a3b8',
          500: '#64748b',
          600: '#475569',
          700: '#334155',
          800: '#1e293b',
          900: '#0f172a',
          950: '#020617',
        },
        brand: {
          orange: 'rgb(var(--primary, 255 107 0) / <alpha-value>)',
          darkOrange: '#e05a00',
          amber: 'rgb(var(--accent, 245 158 11) / <alpha-value>)',
          blue: 'rgb(var(--secondary, 2 132 199) / <alpha-value>)',
          darkBlue: '#0369a1',
        }
      },
      fontFamily: {
        sans: ['var(--font, Plus Jakarta Sans)', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      }
    },
  },
  plugins: [],
}

