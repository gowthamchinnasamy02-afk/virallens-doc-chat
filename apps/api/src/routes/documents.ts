import { Router } from 'express';
import multer from 'multer';
import type { DocumentService } from '../services/documentService.js';
import type { AuthService } from '../services/authService.js';
import { createAuthMiddleware, type AuthenticatedRequest } from '../middleware/auth.js';
import { HttpError } from '../errors.js';

export function createDocumentsRouter(
  documentService: DocumentService,
  authService: AuthService,
  maxUploadBytes: number,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(authService);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadBytes },
  });

  router.use(requireAuth);

  router.get('/', (req: AuthenticatedRequest, res, next) => {
    try {
      const documents = documentService.listDocuments(req.user!.id);
      res.json({ documents });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.id);
      const document = documentService.getDocumentDetail(req.user!.id, id);
      res.json({ document });
    } catch (err) {
      next(err);
    }
  });

  router.post('/upload', upload.single('file'), async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.file) {
        throw new HttpError(400, 'Please attach a file to upload.', 'MISSING_FILE');
      }
      const targetDocumentId =
        typeof req.body?.targetDocumentId === 'string' && req.body.targetDocumentId.trim()
          ? req.body.targetDocumentId.trim()
          : undefined;

      const result = await documentService.uploadDocument({
        userId: req.user!.id,
        buffer: req.file.buffer,
        originalFilename: req.file.originalname,
        mimeType: req.file.mimetype,
        targetDocumentId,
      });

      res.status(result.deduplicated ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/versions/:versionId/activate', (req: AuthenticatedRequest, res, next) => {
    try {
      const document = documentService.activateVersion(
        req.user!.id,
        String(req.params.id),
        String(req.params.versionId),
      );
      res.json({ document });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/download', (req: AuthenticatedRequest, res, next) => {
    try {
      const versionId =
        typeof req.query.versionId === 'string' ? req.query.versionId : undefined;
      const file = documentService.getVersionFileForDownload(
        req.user!.id,
        String(req.params.id),
        versionId,
      );
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${encodeURIComponent(file.filename)}"`,
      );
      res.sendFile(file.filePath);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', (req: AuthenticatedRequest, res, next) => {
    try {
      const result = documentService.deleteDocument(req.user!.id, String(req.params.id));
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
