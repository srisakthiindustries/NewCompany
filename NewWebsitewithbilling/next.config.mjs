export default {
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  outputFileTracingIncludes: {
    '/*': ['./server/*.sql', './server/reference-copy.json'],
    '/api/*': ['./public/assets/**/*', './public/uploads/**/*']
  },
  async rewrites() {
    return {
      beforeFiles: [
        '/robots.txt',
        '/sitemap.xml',
        '/.well-known/website-routing',
        '/assets/:path*',
        '/uploads/:path*'
      ].map((source) => ({ source, destination: '/api' })),
      afterFiles: [],
      fallback: []
    };
  }
};
