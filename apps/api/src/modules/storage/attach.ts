import { BadRequestException } from '@nestjs/common';
import type { Tx } from '../../prisma/tenant-db.service.js';

/**
 * Attaches uploaded files to a record. Only the uploader's own, still-unattached
 * files can be attached, so nobody can re-parent someone else's upload.
 */
export async function attachFiles(
  tx: Tx, userId: string, fileIds: string[] | undefined,
  parent: { homeworkId: string } | { submissionId: string } | { materialId: string },
) {
  const ids = [...new Set(fileIds ?? [])];
  if (!ids.length) return;
  const { count } = await tx.storedFile.updateMany({
    where: { id: { in: ids }, uploadedById: userId, homeworkId: null, submissionId: null, materialId: null },
    data: parent,
  });
  if (count !== ids.length) throw new BadRequestException('Some files are not yours to attach, or are already attached elsewhere');
}
