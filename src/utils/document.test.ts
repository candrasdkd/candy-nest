import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { getFileType, isEnvFile, validateDocFile, downloadDocumentFiles } from './document';

const mockSave = vi.fn();
const mockAddPage = vi.fn();
const mockDeletePage = vi.fn();
const mockAddImage = vi.fn();

vi.mock('jspdf', () => ({
  jsPDF: vi.fn().mockImplementation(() => ({
    getImageProperties: () => ({ width: 800, height: 1200 }),
    deletePage: mockDeletePage,
    addPage: mockAddPage,
    addImage: mockAddImage,
    save: mockSave,
    internal: {
      pageSize: {
        getWidth: () => 210,
        getHeight: () => 297,
      },
    },
  })),
}));

describe('document file utilities', () => {
  it('mengenali variasi nama file environment meski MIME kosong', () => {
    const envFile = new File(['API_KEY=secret'], ['.env'].join(''), { type: '' });
    const localEnvFile = new File(['API_URL=test'], '.env.local', { type: 'text/plain' });
    const namedEnvFile = new File(['NODE_ENV=test'], 'app.env', { type: 'text/plain' });

    expect(isEnvFile(envFile)).toBe(true);
    expect(isEnvFile(localEnvFile)).toBe(true);
    expect(isEnvFile(namedEnvFile)).toBe(true);
    expect(getFileType(envFile.type, envFile.name)).toBe('env');
    expect(validateDocFile(envFile)).toBeNull();
    expect(validateDocFile(localEnvFile)).toBeNull();
  });

  it('tidak mengizinkan file teks biasa yang bukan ENV', () => {
    const textFile = new File(['catatan'], 'catatan.txt', { type: 'text/plain' });
    expect(isEnvFile(textFile)).toBe(false);
    expect(validateDocFile(textFile)).toContain('tidak didukung');
  });
});

describe('downloadDocumentFiles', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('mengunduh seluruh halaman PDF multi-file dengan penamaan _hal_1, _hal_2 dan jeda antar unduhan', async () => {
    const blob = new Blob(['pdf'], { type: 'application/pdf' });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      blob: () => Promise.resolve(blob),
    });
    vi.stubGlobal('fetch', fetchMock);

    const createObjectURLMock = vi.fn().mockReturnValue('blob:mock-url');
    const revokeObjectURLMock = vi.fn();
    window.URL.createObjectURL = createObjectURLMock;
    window.URL.revokeObjectURL = revokeObjectURLMock;

    const clickedDownloads: string[] = [];
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName === 'a') {
        el.click = () => {
          clickedDownloads.push((el as HTMLAnchorElement).download);
        };
      }
      return el;
    });

    const promise = downloadDocumentFiles(
      ['https://example.com/p1.pdf', 'https://example.com/p2.pdf'],
      'Akta',
      'pdf'
    );

    await vi.runAllTimersAsync();
    await promise;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(clickedDownloads).toEqual(['Akta_hal_1.pdf', 'Akta_hal_2.pdf']);
    expect(revokeObjectURLMock).toHaveBeenCalledTimes(2);
  });

  it('menggabungkan gambar multi-halaman menjadi satu file PDF saat download', async () => {
    mockSave.mockClear();
    mockAddPage.mockClear();
    mockAddImage.mockClear();

    const blob = new Blob(['img'], { type: 'image/jpeg' });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      blob: () => Promise.resolve(blob),
    });
    vi.stubGlobal('fetch', fetchMock);

    await downloadDocumentFiles(
      ['https://example.com/hal1.jpg', 'https://example.com/hal2.jpg'],
      'KTP',
      'image'
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mockAddPage).toHaveBeenCalledTimes(2);
    expect(mockAddImage).toHaveBeenCalledTimes(2);
    expect(mockSave).toHaveBeenCalledWith('KTP.pdf');
  });
});
