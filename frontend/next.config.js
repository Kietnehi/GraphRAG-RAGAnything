/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  typescript: {
    ignoreBuildErrors: true, // For faster development container runs
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
}

module.exports = nextConfig
