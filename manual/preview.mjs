import express from 'express'
import { fileURLToPath } from 'node:url'
const app = express()
app.use(express.static(fileURLToPath(new URL('./dist/', import.meta.url)), { etag: false, maxAge: 0 }))
app.listen(3230, '127.0.0.1', () => console.log('Echo 설명서 · http://127.0.0.1:3230/'))
