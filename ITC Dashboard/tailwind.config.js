/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: '#0f223d',
        ink: '#0b1220',
        mist: '#f4f7fb',
        steel: '#a9b4c3',
        success: '#18a066',
        warning: '#d97706',
        danger: '#dc2626',
      },
      boxShadow: {
        card: '0 18px 45px -35px rgba(15, 34, 61, 0.45), 0 6px 18px -12px rgba(15, 34, 61, 0.35)',
        lift: '0 24px 60px -38px rgba(15, 34, 61, 0.55)',
      },
      borderRadius: {
        xl: '18px',
      },
      fontFamily: {
        display: ['"Space Grotesk"', '"Segoe UI"', 'sans-serif'],
        body: ['"IBM Plex Sans"', '"Segoe UI"', 'sans-serif'],
      },
      keyframes: {
        floatIn: {
          '0%': { opacity: '0', transform: 'translateY(12px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        pulseSoft: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.65' },
        },
      },
      animation: {
        floatIn: 'floatIn 0.6s ease-out',
        pulseSoft: 'pulseSoft 2.4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
}
