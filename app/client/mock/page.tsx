import { notFound } from 'next/navigation'
import { isDebugBlocked } from '@/lib/debug-gate'
import { env } from '@/lib/env'
import MockContent from './MockContent'

export const dynamic = 'force-dynamic'

export default function MockPage() {
  if (isDebugBlocked(env.NODE_ENV, env.TESTING)) {
    notFound()
  }

  return <MockContent />
}
