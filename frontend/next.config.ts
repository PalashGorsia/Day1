import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone', // small production Docker image
  reactStrictMode: true,
};

export default nextConfig;
