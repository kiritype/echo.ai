import express from 'express'
import { resolve } from 'node:path'

export function serveProduction(app: express.Express, manual?: string) {
  app.use((_req, res, next) => {
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
    next()
  })
  if (manual) app.use('/manual', express.static(manual))
  app.use(express.static(resolve('dist')))
}
