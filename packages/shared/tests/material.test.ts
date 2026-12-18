import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  browserView, clockText, materialAccept, materialFormatOf, materialSignatureFits, materialViewOf, pagedMaterialTypes, pagedView, sectionAt, viewerPage,
} from '../src/material.ts'

const pdf = { file: { id: 'f', name: 'a.pdf', type: 'application/pdf', bytes: 1 } }
const pptx = { file: { id: 'f', name: 'a.pptx', type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', bytes: 1 } }
const docx = { file: { id: 'f', name: 'a.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: 1 } }

test('formats are known by extension, checked by signature, and audio or video offered only with transcription', () => {
  assert.deepEqual(materialFormatOf('Notes.MD'), { extension: 'md', type: 'text/markdown', view: 'text' })
  assert.equal(materialFormatOf('archive.zip'), undefined)
  assert.equal(materialViewOf('video/mp4'), 'video')
  assert.equal(materialViewOf('application/zip'), undefined)
  assert.ok(materialSignatureFits('application/pdf', '%PDF-1.7\n%%EO'))
  assert.ok(!materialSignatureFits('application/pdf', 'PK\x03\x04xxxxxxxx'))
  assert.ok(materialSignatureFits('text/markdown', 'anything at all'))
  assert.ok(materialSignatureFits('audio/mp4', '\0\0\0 ftypM4A '))
  assert.ok(!materialAccept(false).includes('.mp3'))
  assert.ok(materialAccept(true).includes('.mp3') && materialAccept(true).includes('.docx'))
})

test('a viewer pages through a PDF by its pages and any other format by its sections', () => {
  const sections = [{ page: 3 }, { page: 5 }]
  assert.equal(viewerPage(pdf, sections[1]!, 1), 5)
  assert.equal(viewerPage(docx, sections[1]!, 1), 2)
  assert.equal(viewerPage({ file: null }, {}, 0), 1)
  assert.equal(sectionAt({ ...pdf, sections }, 5), sections[1])
  assert.equal(sectionAt({ ...docx, sections }, 2), sections[1])
  assert.equal(sectionAt({ ...docx, sections }, 3), undefined)
  // A PDF section without a page is on the first page, both ways.
  const unpaged = [{}, { page: 2 }]
  assert.equal(viewerPage(pdf, unpaged[0]!, 0), 1)
  assert.equal(sectionAt({ ...pdf, sections: unpaged }, 1), unpaged[0])
})

test('a presentation is paged like a PDF: its sections on their slides, shown slide by slide and saved, not opened, by a browser', () => {
  assert.equal(materialViewOf(pptx.file.type), 'slides')
  assert.ok(pagedView('slides') && pagedView('pdf') && !pagedView('text') && !pagedView('video'))
  assert.deepEqual([...pagedMaterialTypes].sort(), [pdf.file.type, pptx.file.type].sort())
  // A long slide read in two sections keeps its slide; the next slide follows it.
  const slides = [{ page: 1 }, { page: 1 }, { page: 2 }]
  assert.deepEqual(slides.map((section, index) => viewerPage(pptx, section, index)), [1, 1, 2])
  assert.equal(sectionAt({ ...pptx, sections: slides }, 2), slides[2])
  assert.ok(browserView('pdf') && browserView('audio') && !browserView('slides') && !browserView('text'))
})

test('a transcript moment reads as minutes and seconds, or hours past an hour', () => {
  assert.equal(clockText(65_400), '1:05')
  assert.equal(clockText(3_725_000), '1:02:05')
})
