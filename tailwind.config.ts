import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#eefbf3", 100: "#d7f5e3", 200: "#b2ebc9", 300: "#7fdca8",
          400: "#45c47f", 500: "#22a85e", 600: "#15874a", 700: "#126c3d",
          800: "#105633", 900: "#0d472b",
        },
      },
      fontFamily: {
        sans: ["Inter", "Hind Siliguri", "Noto Sans Bengali", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
