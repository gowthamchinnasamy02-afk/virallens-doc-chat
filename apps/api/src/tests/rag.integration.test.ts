import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppContext } from '../app.js';

async function buildSampleMultiPagePdfWithTable(): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Page 1: Prose + 3-column table
  const page1 = pdfDoc.addPage([612, 792]);
  page1.drawText('Enterprise Pricing Schedule', { x: 50, y: 740, size: 18, font: bold });
  page1.drawText('This schedule outlines annual subscription tiers and service level guarantees.', {
    x: 50,
    y: 710,
    size: 11,
    font,
  });

  // Table rows with clear column x-positions (50, 230, 410)
  const rows: Array<[string, string, string]> = [
    ['Plan', 'Monthly Fee', 'SLA Uptime'],
    ['Starter', '$49', '99.5%'],
    ['Growth', '$199', '99.9%'],
    ['Enterprise', '$499', '99.99%'],
  ];

  let y = 665;
  for (let r = 0; r < rows.length; r++) {
    const [col1, col2, col3] = rows[r]!;
    const rowFont = r === 0 ? bold : font;
    page1.drawText(col1, { x: 50, y, size: 11, font: rowFont });
    page1.drawText(col2, { x: 230, y, size: 11, font: rowFont });
    page1.drawText(col3, { x: 410, y, size: 11, font: rowFont });
    y -= 22;
  }

  // Page 2: Section heading & specific clause
  const page2 = pdfDoc.addPage([612, 792]);
  page2.drawText('2. Termination & Notice', { x: 50, y: 740, size: 16, font: bold });
  page2.drawText(
    'Either party may terminate this agreement with a written notice period of 45 days prior to renewal.',
    { x: 50, y: 710, size: 11, font },
  );

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

describe('ViralLens Document Chat — End-to-End Guarantees', () => {
  let tmpRoot: string;
  let ctx: AppContext;

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'virallens-test-'));
    ctx = createApp({
      dataDir: path.join(tmpRoot, 'data'),
      storageDir: path.join(tmpRoot, 'storage'),
      dbPath: path.join(tmpRoot, 'data', 'test.sqlite'),
      jwtSecret: 'test-secret-key-for-integration-suite-only',
      llmProvider: 'extractive',
    });
  });

  afterAll(() => {
    ctx.database.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('enforces strict multi-tenant privacy isolation across users', async () => {
    const aliceSignup = await request(ctx.app).post('/api/auth/signup').send({
      name: 'Alice',
      email: 'alice@example.com',
      password: 'Password123!',
    });
    expect(aliceSignup.status).toBe(201);
    const aliceToken = aliceSignup.body.token as string;

    const bobSignup = await request(ctx.app).post('/api/auth/signup').send({
      name: 'Bob',
      email: 'bob@example.com',
      password: 'Password123!',
    });
    expect(bobSignup.status).toBe(201);
    const bobToken = bobSignup.body.token as string;

    // Alice uploads confidential contract
    const uploadRes = await request(ctx.app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${aliceToken}`)
      .attach('file', Buffer.from('Project Cobalt total contract value is $98,500 USD.'), {
        filename: 'project-cobalt-msa.txt',
        contentType: 'text/plain',
      });

    expect(uploadRes.status).toBe(201);
    const aliceDocId = uploadRes.body.document.id as string;

    // Bob cannot list, inspect, download, or delete Alice's document
    const bobList = await request(ctx.app)
      .get('/api/documents')
      .set('Authorization', `Bearer ${bobToken}`);
    expect(bobList.status).toBe(200);
    expect(bobList.body.documents).toHaveLength(0);

    const bobGet = await request(ctx.app)
      .get(`/api/documents/${aliceDocId}`)
      .set('Authorization', `Bearer ${bobToken}`);
    expect(bobGet.status).toBe(404);

    const bobDownload = await request(ctx.app)
      .get(`/api/documents/${aliceDocId}/download`)
      .set('Authorization', `Bearer ${bobToken}`);
    expect(bobDownload.status).toBe(404);

    const bobDelete = await request(ctx.app)
      .delete(`/api/documents/${aliceDocId}`)
      .set('Authorization', `Bearer ${bobToken}`);
    expect(bobDelete.status).toBe(404);

    // Bob's RAG query never leaks Alice's document
    const bobQuery = await request(ctx.app)
      .post('/api/chat/query')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ question: 'What is Project Cobalt total contract value?' });

    expect(bobQuery.status).toBe(200);
    expect(bobQuery.body.assistantMessage.abstained).toBe(true);
    expect(bobQuery.body.assistantMessage.content).not.toContain('98,500');
  });

  it('extracts multi-page PDF tables structurally and cites exact pages', async () => {
    const loginRes = await request(ctx.app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'Password123!',
    });
    const aliceToken = loginRes.body.token as string;

    const pdfBuffer = await buildSampleMultiPagePdfWithTable();
    const uploadRes = await request(ctx.app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${aliceToken}`)
      .attach('file', pdfBuffer, {
        filename: 'enterprise-pricing.pdf',
        contentType: 'application/pdf',
      });

    expect(uploadRes.status).toBe(201);
    const active = uploadRes.body.document.activeVersion;
    expect(active.pageCount).toBe(2);
    expect(active.tableCount).toBeGreaterThanOrEqual(1);
    expect(active.summary.length).toBeGreaterThan(10);

    // Query table on page 1
    const tableQuery = await request(ctx.app)
      .post('/api/chat/query')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ question: 'What is the Monthly Fee and SLA Uptime for Enterprise?' });

    expect(tableQuery.status).toBe(200);
    const msg1 = tableQuery.body.assistantMessage;
    expect(msg1.abstained).toBe(false);
    expect(msg1.content).toContain('$499');
    expect(msg1.content).toContain('99.99%');
    expect(msg1.citations[0].pageStart).toBe(1);
    expect(msg1.citations[0].hasTable).toBe(true);

    // Query clause on page 2
    const page2Query = await request(ctx.app)
      .post('/api/chat/query')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ question: 'What is the written notice period for termination?' });

    expect(page2Query.status).toBe(200);
    const msg2 = page2Query.body.assistantMessage;
    expect(msg2.abstained).toBe(false);
    expect(msg2.content).toContain('45 days');
    expect(msg2.citations[0].pageStart).toBe(2);
  });

  it('abstains cleanly when no supporting evidence exists', async () => {
    const loginRes = await request(ctx.app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'Password123!',
    });
    const aliceToken = loginRes.body.token as string;

    const res = await request(ctx.app)
      .post('/api/chat/query')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ question: 'What is the CEO favorite flavor of gelato in Milan?' });

    expect(res.status).toBe(200);
    expect(res.body.assistantMessage.abstained).toBe(true);
    expect(res.body.assistantMessage.confidence).toBe('abstained');
    expect(res.body.assistantMessage.citations).toHaveLength(0);
  });

  it('supersedes older versions and hard-deletes all artifacts when deleted', async () => {
    const loginRes = await request(ctx.app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'Password123!',
    });
    const aliceToken = loginRes.body.token as string;

    // Upload v1
    const v1Res = await request(ctx.app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${aliceToken}`)
      .attach(
        'file',
        Buffer.from('# Refund Policy\n\nCustomer refund requests are accepted within 14 days of purchase.'),
        { filename: 'refund-policy.md', contentType: 'text/markdown' },
      );
    expect(v1Res.status).toBe(201);
    const docId = v1Res.body.document.id as string;
    expect(v1Res.body.document.activeVersion.versionNumber).toBe(1);

    // Query v1
    const q1 = await request(ctx.app)
      .post('/api/chat/query')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ question: 'How many days is the customer refund window?' });
    expect(q1.body.assistantMessage.content).toContain('14 days');
    expect(q1.body.assistantMessage.citations[0].versionNumber).toBe(1);

    // Upload v2 (auto-versioned by filename normalization)
    const v2Res = await request(ctx.app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${aliceToken}`)
      .attach(
        'file',
        Buffer.from('# Refund Policy\n\nCustomer refund requests are accepted within 60 days of purchase.'),
        { filename: 'refund-policy_v2.md', contentType: 'text/markdown' },
      );
    expect(v2Res.status).toBe(201);
    expect(v2Res.body.document.id).toBe(docId);
    expect(v2Res.body.replacedVersion).toBe(1);
    expect(v2Res.body.document.versionCount).toBe(2);
    expect(v2Res.body.document.activeVersion.versionNumber).toBe(2);

    // Query after v2: must return 60 days (v2) and NEVER 14 days (v1)
    const q2 = await request(ctx.app)
      .post('/api/chat/query')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ question: 'How many days is the customer refund window?' });
    expect(q2.body.assistantMessage.abstained).toBe(false);
    expect(q2.body.assistantMessage.content).toContain('60 days');
    expect(q2.body.assistantMessage.content).not.toContain('14 days');
    expect(q2.body.assistantMessage.citations[0].versionNumber).toBe(2);

    // Hard delete document
    const delRes = await request(ctx.app)
      .delete(`/api/documents/${docId}`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    // Verify 0 DB rows & 0 files remain for this document
    const remainingChunks = ctx.database.db
      .prepare('SELECT COUNT(*) AS cnt FROM chunks WHERE document_id = ?')
      .get(docId) as { cnt: number };
    expect(remainingChunks.cnt).toBe(0);

    const remainingVersions = ctx.database.db
      .prepare('SELECT COUNT(*) AS cnt FROM document_versions WHERE document_id = ?')
      .get(docId) as { cnt: number };
    expect(remainingVersions.cnt).toBe(0);

    // Verify storage directory for this doc is wiped
    const docStorageDirs = fs
      .readdirSync(ctx.config.storageDir)
      .flatMap((u) => fs.readdirSync(path.join(ctx.config.storageDir, u)));
    expect(docStorageDirs).not.toContain(docId);

    // Querying after hard delete must abstain with no trace of deleted content
    const q3 = await request(ctx.app)
      .post('/api/chat/query')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ question: 'How many days is the customer refund window?' });
    expect(q3.body.assistantMessage.abstained).toBe(true);
    expect(q3.body.assistantMessage.content).not.toContain('60 days');
    expect(q3.body.assistantMessage.content).not.toContain('14 days');
  });
});
