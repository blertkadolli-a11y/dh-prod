import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
    poweredByHeader: false,
    devIndicators: false,

    // Every image on the site is a plain <img> — nothing uses next/image — so
    // the optimizer is dead weight here. Declaring this explicitly also makes
    // `sharp` provably irrelevant, which is what Vercel's npm 11 warns about
    // during install ("sharp has install scripts not yet covered by
    // allowScripts"). That warning is cosmetic: the package is an optional
    // transitive dependency this site never calls.
    images: {
        unoptimized: true
    },

    experimental: {
        optimizePackageImports: ['lucide-react']
    },

    // Dev server only (ignored by `next build`): lets a phone on the same
    // Wi-Fi load the site from this Mac's LAN address, to test tickets and the
    // QR codes on a real device. A wildcard because the router can hand the Mac
    // a new address; SITE_URL in .env.local still has to match the current one.
    allowedDevOrigins: ['192.168.*.*']

    // Removed, all inherited from the boilerplate's original host and wrong for
    // Vercel:
    //   output: 'standalone'      Vercel does its own packaging.
    //   experimental.cpus: 1      Capped the builder to one core.
    //   experimental.workerThreads: false
    //   typescript.ignoreBuildErrors: true
    //     ^ the dangerous one: a type error would have shipped silently rather
    //       than failing the build. `npm run typecheck` passes, so this is now
    //       enforced on every deploy.
}

export default nextConfig
