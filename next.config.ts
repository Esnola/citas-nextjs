import type { NextConfig } from "next";
const config:NextConfig={
  distDir:process.env.NEXT_TEST_DIST_DIR ?? ".next",
  // Explicit deploy-only opt-out; normal builds keep TypeScript validation.
  typescript:{ignoreBuildErrors:process.env.CITAS_DEPLOY_SKIP_TYPECHECK === "true"},
  devIndicators:false,
  poweredByHeader:false,
  logging:{incomingRequests:false},
  async headers(){return [{source:"/:path*",headers:[
    {key:"Referrer-Policy",value:"no-referrer"},
    {key:"X-Content-Type-Options",value:"nosniff"},
    {key:"X-Frame-Options",value:"DENY"},
    {key:"Permissions-Policy",value:"camera=(), microphone=(), geolocation=()"},
  ]}];},
};
export default config;
