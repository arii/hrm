#!/bin/bash
set -euo pipefail

echo "📦 Packaging HRM (Production Build + Custom Server)..."

# 1. Clean previous artifacts
rm -rf release_build
mkdir -p release_build

# 2. Copy the Next.js production build as the base (.next_prod,
# non-standalone: the custom server is the entry, see #9975), plus the
# production dependencies the standalone tracer used to provide.
echo "📋 Copying production build..."
cp -r .next_prod release_build/
cp package.json pnpm-lock.yaml release_build/
echo "📋 Installing production dependencies..."
(cd release_build && pnpm install --prod --frozen-lockfile --ignore-workspace)

# 3. Restore Client-Side Static Assets
# '.next_prod/static' already rides along with the build copy above.
echo "📋 Restoring static assets..."
mkdir -p release_build/public
cp -r public/* release_build/public/

# 4. Copy Custom Server Artifacts
# Your 'server.mjs' expects to find '.next' in the same directory.
echo "📋 Adding custom server..."
cp -r dist release_build/

# 5. Copy Production Configuration & Scripts
echo "📋 Adding production config and runtime scripts..."
cp deploy/next.config.js release_build/
cp deploy/ecosystem.config.cjs release_build/
cp deploy/start-production.sh release_build/
mkdir -p release_build/scripts
# Only copy runtime scripts, exclude dev/test scripts if desired
cp scripts/deploy-artifact.sh release_build/scripts/
cp scripts/verify-deployment.sh release_build/scripts/

# 6. Critical: Dependency Manifests
# Include package.json and lock file for reference and optional install on server
cp package.json release_build/
cp pnpm-lock.yaml release_build/

# 7. Create the Tarball
echo "🗜️ Compressing release..."
cd release_build
tar -czf ../release.tar.gz .
cd ..
rm -rf release_build

echo "✅ Hybrid Artifact 'release.tar.gz' ready."
