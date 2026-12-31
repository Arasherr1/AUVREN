import { db, cache, kv, fetch, EndpointError } from 'sdk'
import { dispatch } from '../lib/auvren.js'

// The host verifies initData before this endpoint runs. Never use an identity
// supplied in input or return a database error to a client.
export default async function auvren(input, ctx) {
  const result = await dispatch({ db, cache, kv, fetch, request: fetch }, input, ctx?.initData)
  if (result.error) {
    const { message, status, code } = result.error
    throw new EndpointError(message, { status, code })
  }
  return result
}
