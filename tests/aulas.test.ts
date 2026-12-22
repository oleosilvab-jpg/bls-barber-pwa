import test from 'node:test'
import assert from 'node:assert/strict'
import { youtubeId } from '../src/lib/aulas.ts'

test('lê o ID de todos os formatos de link do YouTube', () => {
  for (const l of ['https://www.youtube.com/watch?v=abc_DEF-123&t=10s', 'https://youtu.be/abc_DEF-123?si=xyz', 'youtube.com/shorts/abc_DEF-123',
    'https://m.youtube.com/watch?list=PL1&v=abc_DEF-123', 'https://www.youtube.com/live/abc_DEF-123', 'https://www.youtube-nocookie.com/embed/abc_DEF-123', ' abc_DEF-123 '])
    assert.equal(youtubeId(l), 'abc_DEF-123', l)
})

test('recusa o que não é vídeo do YouTube', () => {
  for (const l of ['', 'texto qualquer', 'https://vimeo.com/123456789', 'https://youtube.com/@canal', 'https://youtube.com/playlist?list=PL1',
    'https://youtube.com.golpe.com/watch?v=abc_DEF-123', 'https://youtu.be/curto', 'javascript:alert(1)'])
    assert.equal(youtubeId(l), null, l)
})
