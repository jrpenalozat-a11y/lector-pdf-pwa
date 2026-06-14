/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  webpack: (config) => {
    // pdfjs-dist intenta resolver 'canvas' (solo Node). En el navegador no lo usamos
    // (solo extraemos texto), así que lo desactivamos para que el build no falle.
    config.resolve.alias.canvas = false;
    return config;
  },
};

export default nextConfig;
