/**
 * @file This script generates an OpenAPI specification from Zod schemas.
 *
 * @see /docs/decisions/0003-automated-api-documentation.md
 */

import { writeFileSync } from 'fs'
import { resolve } from 'path'
import {
  OpenApiGeneratorV3,
  OpenAPIRegistry,
} from '@asteasolutions/zod-to-openapi'
import * as Schemas from '../lib/validation/schemas'

const registry = new OpenAPIRegistry()

// Register all schemas
Object.entries(Schemas).forEach(([name, schema]) => {
  registry.register(name, schema)
})

const generator = new OpenApiGeneratorV3(registry.definitions)
const openapiSpec = generator.generateDocument({
  openapi: '3.0.0',
  info: {
    title: 'Heart Rate Monitor API',
    version: '1.0.0',
  },
})

const outputPath = resolve(process.cwd(), 'public', 'openapi.json')
writeFileSync(outputPath, JSON.stringify(openapiSpec, null, 2))

console.log(`✅ OpenAPI specification generated at ${outputPath}`)
