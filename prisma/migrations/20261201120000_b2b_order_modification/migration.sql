-- Admin order modification: superseded preliminary documents and audit event types.
ALTER TYPE "B2bDocumentStatus" ADD VALUE IF NOT EXISTS 'SUPERSEDED';
ALTER TYPE "B2bOrderEventType" ADD VALUE IF NOT EXISTS 'ORDER_MODIFIED';
ALTER TYPE "B2bOrderEventType" ADD VALUE IF NOT EXISTS 'DOCUMENT_SUPERSEDED';
