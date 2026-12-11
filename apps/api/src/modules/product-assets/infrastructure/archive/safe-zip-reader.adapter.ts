import { readSafeZip } from '../../../../shared/documents/safe-zip-reader';
import type {
  ArchiveEntry,
  ArchiveReaderPort,
} from '../../domain/ports/product-asset-repository.port';

export class SafeZipReaderAdapter implements ArchiveReaderPort {
  read(content: Uint8Array): ArchiveEntry[] {
    return readSafeZip(content);
  }
}
