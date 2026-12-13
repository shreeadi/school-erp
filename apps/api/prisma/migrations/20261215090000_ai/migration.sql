-- CreateEnum
CREATE TYPE "AiDocumentStatus" AS ENUM ('PENDING', 'INDEXED', 'FAILED');

-- CreateEnum
CREATE TYPE "AiMessageRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateTable
CREATE TABLE "ai_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "status" "AiDocumentStatus" NOT NULL DEFAULT 'PENDING',
    "source_hash" TEXT,
    "embedding_model" TEXT,
    "chunk_count" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "indexed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ai_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_chunks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "embedding" vector(512) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ai_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "AiMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "sources" JSONB,
    "mode" TEXT,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_documents_school_id_status_idx" ON "ai_documents"("school_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_documents_material_id_school_id_key" ON "ai_documents"("material_id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_documents_id_school_id_key" ON "ai_documents"("id", "school_id");

-- CreateIndex
CREATE INDEX "ai_chunks_school_id_material_id_idx" ON "ai_chunks"("school_id", "material_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_chunks_document_id_ordinal_key" ON "ai_chunks"("document_id", "ordinal");

-- CreateIndex
CREATE INDEX "ai_conversations_school_id_user_id_updated_at_idx" ON "ai_conversations"("school_id", "user_id", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_conversations_id_school_id_key" ON "ai_conversations"("id", "school_id");

-- CreateIndex
CREATE INDEX "ai_messages_conversation_id_created_at_idx" ON "ai_messages"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_messages_school_id_user_id_role_created_at_idx" ON "ai_messages"("school_id", "user_id", "role", "created_at");

-- AddForeignKey
ALTER TABLE "ai_documents" ADD CONSTRAINT "ai_documents_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_documents" ADD CONSTRAINT "ai_documents_material_id_school_id_fkey" FOREIGN KEY ("material_id", "school_id") REFERENCES "study_materials"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_chunks" ADD CONSTRAINT "ai_chunks_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_chunks" ADD CONSTRAINT "ai_chunks_document_id_school_id_fkey" FOREIGN KEY ("document_id", "school_id") REFERENCES "ai_documents"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_user_id_school_id_fkey" FOREIGN KEY ("user_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_conversation_id_school_id_fkey" FOREIGN KEY ("conversation_id", "school_id") REFERENCES "ai_conversations"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ════════════════════════════════════════════════════════════════════════
-- Row-Level Security for every phase 5 table. The AI service reads and
-- writes ai_documents and ai_chunks as erp_app, inside a transaction bound
-- to the school from the API's signed tenant context.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY['ai_documents', 'ai_chunks', 'ai_conversations', 'ai_messages'];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (school_id = app_current_school_id())
         WITH CHECK (school_id = app_current_school_id())', t);
  END LOOP;
END $$;

-- Keyword half of hybrid search (the other half is the embedding).
CREATE INDEX ai_chunks_content_fts ON ai_chunks USING gin (to_tsvector('english', content));
-- A chunk belongs to the material of its document.
ALTER TABLE ai_chunks ADD CONSTRAINT ai_chunks_ordinal_chk CHECK (ordinal >= 0 AND length(content) > 0);
ALTER TABLE ai_documents ADD CONSTRAINT ai_documents_chunks_chk CHECK (chunk_count >= 0);

-- ─────────────── New permissions for schools that already exist ───────────────
-- New schools get these from SYSTEM_ROLES (src/modules/access/system-roles.ts).
-- Keep the two lists in step (a test compares them).
DO $$
DECLARE
  sch record;
  g record;
BEGIN
  FOR sch IN SELECT id FROM schools LOOP
    PERFORM set_config('app.current_school_id', sch.id::text, true);
    FOR g IN
      SELECT * FROM (VALUES
        ('SCHOOL_ADMIN', 'ai.assistant:use', 'ALL'),
        ('SCHOOL_ADMIN', 'ai.insights:read', 'ALL'),
        ('SCHOOL_ADMIN', 'ai.analytics:read', 'ALL'),
        ('SCHOOL_ADMIN', 'ai:manage', 'ALL'),
        ('PRINCIPAL', 'ai.assistant:use', 'ALL'),
        ('PRINCIPAL', 'ai.insights:read', 'ALL'),
        ('PRINCIPAL', 'ai.analytics:read', 'ALL'),
        ('ACADEMIC_COORDINATOR', 'ai.assistant:use', 'ALL'),
        ('ACADEMIC_COORDINATOR', 'ai.insights:read', 'ALL'),
        ('ACADEMIC_COORDINATOR', 'ai.analytics:read', 'ALL'),
        ('ACADEMIC_COORDINATOR', 'ai:manage', 'ALL'),
        ('TEACHER', 'ai.assistant:use', 'ASSIGNED'),
        ('TEACHER', 'ai.insights:read', 'ASSIGNED'),
        ('STUDENT', 'ai.assistant:use', 'OWN')
      ) AS v(role_key, permission, scope)
    LOOP
      INSERT INTO role_permissions (id, school_id, role_id, permission, scope)
      SELECT gen_random_uuid(), sch.id, r.id, g.permission, g.scope::"PermissionScope"
      FROM roles r
      WHERE r.school_id = sch.id AND r.key = g.role_key AND r.is_system
      ON CONFLICT (role_id, permission) DO NOTHING;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.current_school_id', '', true);
END $$;
