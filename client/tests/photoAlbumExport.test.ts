import { win32 } from 'node:path';
import * as React from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import i18n from '@/i18n';
import { PhotoAlbumPage } from '@/components/PhotoAlbumPage';
import { usePhotoAlbum } from '@/components/photoAlbum/usePhotoAlbum';
import {
  exportLocalPhotos,
  getDefaultExportDir,
  pickAlbumDirectory,
  savePhotoAlbumPref,
  type PhotoAlbumExportResult,
} from '@/services/photoAlbumService';
import { makeWorkbenchDom } from './stubs/workbenchDom';

vi.mock('@/utils/paths', () => ({ isTauri: () => true, getDataPath: async () => 'C:/Data' }));
vi.mock('@tauri-apps/api/path', () => ({ resolve: win32.resolve }));
const readDir = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/plugin-fs', () => ({ readDir, stat: async () => ({ mtime: null }) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: Object.assign(() => null, {
    getState: () => ({ instances: [], getActiveInstance: () => null }),
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/services/photoAlbumService', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/services/photoAlbumService')>(),
  loadSavedPhotoAlbumPrefs: () => ({
    source: 'game',
    fishingFolder: '',
    feastFolder: '',
    customDir: '',
    feastCustomDir: '',
    gameDir: 'C:/Game',
    exportDir: '',
    quality: 'original',
    incremental: true,
    createUidSubfolder: false,
  }),
  scanLocalPhotoAlbum: async () => ({
    phDataDir: 'C:/Game/PhData',
    accounts: [{
      uid: '123',
      uidDir: 'C:/Game/PhData/123',
      photoCount: 2,
      entries: ['a', 'b'].map((id) => ({ id, timestampMs: null, cacheFile: id + '.cache' })),
    }],
  }),
  loadPhotoPreviewUrl: async () => null,
  getDefaultExportDir: vi.fn(),
  pickAlbumDirectory: vi.fn(),
  savePhotoAlbumPref: vi.fn(),
  exportLocalPhotos: vi.fn(),
}));

const { act, createElement } = React;
const result: PhotoAlbumExportResult = {
  exported: 2,
  skipped: 0,
  failed: 0,
  cancelled: false,
  totalBytes: 42,
  targetDir: 'D:/Photos',
  errors: [],
};
let root: Root;
let dom: ReturnType<typeof makeWorkbenchDom>;
let album: ReturnType<typeof usePhotoAlbum>;

function Album({ open }: { open: boolean }) {
  album = usePhotoAlbum(open);
  return null;
}

async function renderAlbum(open: boolean) {
  await act(async () => root.render(createElement(Album, { open })));
}

const exportAll = () => album.executeExport(album.exportTargets);
const exportSingle = () => album.executeExport([album.visibleEntries[0]]);

beforeEach(async () => {
  vi.resetAllMocks();
  readDir.mockResolvedValue([{ name: 'fish.png', isFile: true }]);
  vi.mocked(getDefaultExportDir).mockResolvedValue('');
  vi.mocked(pickAlbumDirectory).mockResolvedValue(null);
  vi.mocked(exportLocalPhotos).mockResolvedValue(result);
  dom = makeWorkbenchDom();
  const { document } = dom;
  vi.stubGlobal('React', React);
  vi.stubGlobal('requestAnimationFrame', dom.scheduleFrame);
  vi.stubGlobal('cancelAnimationFrame', dom.cancelFrame);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', document.defaultView);
  const { createRoot } = await import('react-dom/client');
  const container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('retries a failed default directory lookup on the first export', async () => {
  vi.mocked(getDefaultExportDir).mockRejectedValueOnce(new Error('initial lookup'));
  await renderAlbum(true);
  expect(album.exportDir).toBe('');
  vi.mocked(getDefaultExportDir).mockResolvedValueOnce(result.targetDir);
  await act(exportAll);
  expect(album.lastExportResult).toEqual(result);
});

function button(key: string) {
  const label = i18n.t(key, { count: 2 });
  const match = dom.document.body.elements('button').find((el) =>
    el.getAttribute('aria-label') === label || el.textContent === label,
  );
  expect(match, label).toBeDefined();
  return match!;
}

it('reserves the directory picker before a second click or an export can open another one', async () => {
  await act(async () => root.render(createElement(PhotoAlbumPage, { open: true })));
  const picker = Promise.withResolvers<string>();
  vi.mocked(pickAlbumDirectory).mockReturnValue(picker.promise);
  await act(async () => {
    button('photoAlbum.chooseExportDir').click();
    button('photoAlbum.chooseExportDir').click();
    button('photoAlbum.exportAll').click();
  });
  expect(pickAlbumDirectory).toHaveBeenCalledTimes(1);
  expect(button('photoAlbum.chooseExportDir').matches(':disabled')).toBe(true);
  expect(button('photoAlbum.exportAll').matches(':disabled')).toBe(true);
  expect(dom.document.body.textContent).not.toContain(i18n.t('photoAlbum.exportingProgress', {
    done: 0, total: 2, file: i18n.t('common.loading'),
  }));
  await act(async () => picker.resolve(result.targetDir));
  expect(exportLocalPhotos).not.toHaveBeenCalled();
  expect(button('photoAlbum.exportAll').matches(':disabled')).toBe(false);
  await act(async () => button('photoAlbum.exportAll').click());
  expect(exportLocalPhotos).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ outputDir: result.targetDir }));
});

it('disables both export buttons while preparing and shows cancellation in the album', async () => {
  const { body } = dom.document;
  await act(async () => root.render(createElement(PhotoAlbumPage, { open: true })));
  const directory = Promise.withResolvers<string>();
  const writing = Promise.withResolvers<PhotoAlbumExportResult>();
  vi.mocked(getDefaultExportDir).mockReturnValueOnce(directory.promise);
  vi.mocked(exportLocalPhotos).mockReturnValueOnce(writing.promise);
  await act(async () => button('photoAlbum.exportAll').click());
  expect(button('photoAlbum.exportAll').matches(':disabled')).toBe(true);
  expect(button('photoAlbum.chooseExportDir').matches(':disabled')).toBe(true);
  expect(body.textContent).toContain(i18n.t('photoAlbum.exportingProgress', {
    done: 0,
    total: 2,
    file: i18n.t('common.loading'),
  }));
  await act(async () => button('photoAlbum.previewPhoto').click());
  expect(button('photoAlbum.exportSingle').matches(':disabled')).toBe(true);
  await act(async () => button('common.close').click());
  await act(async () => directory.resolve(result.targetDir));
  await act(async () => button('common.cancel').click());
  expect(vi.mocked(exportLocalPhotos).mock.calls[0][0].signal?.aborted).toBe(true);
  await act(async () => writing.resolve({ ...result, exported: 1, cancelled: true }));
  expect(button('photoAlbum.exportAll').matches(':disabled')).toBe(false);
  expect(body.textContent).toContain(i18n.t('photoAlbum.exportCancelledToast', { exported: 1, skipped: 0 }));
});

it('keeps a preview export exclusive after closing the preview and allows retry after a file failure', async () => {
  await act(async () => root.render(createElement(PhotoAlbumPage, { open: true })));
  const picker = Promise.withResolvers<string>();
  vi.mocked(pickAlbumDirectory).mockReturnValueOnce(picker.promise);
  // The service resolves with counters for individual file errors instead of rejecting the batch.
  vi.mocked(exportLocalPhotos).mockResolvedValueOnce({
    ...result, exported: 0, failed: 1, totalBytes: 0, errors: [{ photoId: 'b', reason: 'write' }],
  });
  await act(async () => button('photoAlbum.previewPhoto').click());
  await act(async () => button('photoAlbum.exportSingle').click());
  await act(async () => button('common.close').click());
  expect(button('photoAlbum.exportAll').matches(':disabled')).toBe(true);
  await act(async () => picker.resolve(result.targetDir));
  expect(pickAlbumDirectory).toHaveBeenCalledOnce();
  expect(exportLocalPhotos).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    entries: [expect.objectContaining({ id: 'b' })],
  }));
  expect(toast.warning).toHaveBeenCalledOnce();
  expect(toast.error).not.toHaveBeenCalled();
  expect(button('photoAlbum.exportAll').matches(':disabled')).toBe(false);
  await act(async () => button('photoAlbum.exportAll').click());
  expect(exportLocalPhotos).toHaveBeenCalledTimes(2);
  expect(toast.success).toHaveBeenCalledOnce();
});

describe('photo album export ownership (#1368)', () => {
  beforeEach(async () => {
    await renderAlbum(true);
    expect(album.exportTargets).toHaveLength(2);
    expect(getDefaultExportDir).toHaveBeenCalledTimes(1);
    vi.mocked(getDefaultExportDir).mockClear();
  });

  it('accepts only the first click before React renders and while the directory is pending', async () => {
    const directory = Promise.withResolvers<string>();
    vi.mocked(getDefaultExportDir).mockReturnValue(directory.promise);
    await act(async () => {
      void exportAll();
      void exportAll();
    });
    await act(async () => { void exportSingle(); });
    expect(getDefaultExportDir).toHaveBeenCalledTimes(1);
    expect(album.exporting).toBe(true);
    expect(album.exportProgress).toMatchObject({ done: 0, total: 2 });
    await act(async () => directory.resolve(result.targetDir));
    expect(pickAlbumDirectory).not.toHaveBeenCalled();
    expect(exportLocalPhotos).toHaveBeenCalledTimes(1);
    expect(vi.mocked(exportLocalPhotos).mock.calls[0][0].entries).toEqual(album.exportTargets);
    expect(album.lastExportResult).toEqual(result);
    expect(album.exporting).toBe(false);
  });

  it('keeps the preview selection when the header is clicked during the picker', async () => {
    const picker = Promise.withResolvers<string>();
    vi.mocked(pickAlbumDirectory).mockReturnValue(picker.promise);
    await act(async () => { void exportSingle(); });
    await act(async () => { void exportAll(); });
    await act(async () => { void album.handlePickExportDir(); });
    await act(async () => picker.resolve(result.targetDir));
    expect(pickAlbumDirectory).toHaveBeenCalledTimes(1);
    expect(exportLocalPhotos).toHaveBeenCalledTimes(1);
    expect(vi.mocked(exportLocalPhotos).mock.calls[0][0].entries).toEqual([album.visibleEntries[0]]);
  });

  it('recovers from a toolbar picker error and ignores a stale choice after leaving the page', async () => {
    vi.mocked(pickAlbumDirectory).mockRejectedValueOnce(new Error('picker'));
    await act(album.handlePickExportDir);
    expect(toast.error).toHaveBeenCalledOnce();
    expect(album.exporting).toBe(false);
    const picker = Promise.withResolvers<string>();
    vi.mocked(pickAlbumDirectory).mockReturnValueOnce(picker.promise);
    await act(async () => { void album.handlePickExportDir(); });
    await renderAlbum(false);
    await renderAlbum(true);
    vi.mocked(getDefaultExportDir).mockResolvedValueOnce(result.targetDir);
    await act(exportAll);
    await act(async () => picker.resolve('D:/Old'));
    expect(album.exportDir).toBe(result.targetDir);
    expect(savePhotoAlbumPref).not.toHaveBeenCalledWith('exportDir', 'D:/Old');
    expect(album.lastExportResult).toEqual(result);
  });

  it.each(['dismiss', 'forbidden', 'query error', 'picker error', 'export error'])(
    'allows a retry after %s', async (reason) => {
      if (reason === 'forbidden') vi.mocked(pickAlbumDirectory).mockResolvedValueOnce('C:/Game/sub');
      if (reason === 'query error') vi.mocked(getDefaultExportDir).mockRejectedValueOnce(new Error('query'));
      if (reason === 'picker error') vi.mocked(pickAlbumDirectory).mockRejectedValueOnce(new Error('picker'));
      if (reason === 'export error') {
        vi.mocked(getDefaultExportDir).mockResolvedValueOnce(result.targetDir);
        vi.mocked(exportLocalPhotos).mockRejectedValueOnce(new Error('write'));
      }
      await act(exportAll);
      expect(album.exporting).toBe(false);
      expect(album.exportProgress).toBeNull();
      expect(album.lastExportResult).toBeNull();
      expect(toast.error).toHaveBeenCalledTimes(reason === 'dismiss' ? 0 : 1);
      if (reason !== 'export error') {
        expect(exportLocalPhotos).not.toHaveBeenCalled();
        expect(album.exportDir).toBe('');
        expect(savePhotoAlbumPref).not.toHaveBeenCalledWith('exportDir', expect.anything());
      }
      vi.mocked(getDefaultExportDir).mockResolvedValueOnce(result.targetDir);
      await act(exportAll);
      expect(album.lastExportResult).toEqual(result);
      expect(album.exporting).toBe(false);
    },
  );

  it('discards an old picker after leaving and reopening, even with another export running', async () => {
    const picker = Promise.withResolvers<string>();
    vi.mocked(pickAlbumDirectory).mockReturnValueOnce(picker.promise);
    await act(async () => { void exportAll(); });
    await renderAlbum(false);
    await renderAlbum(true);
    expect(album.exporting).toBe(false);
    const writing = Promise.withResolvers<PhotoAlbumExportResult>();
    vi.mocked(getDefaultExportDir).mockResolvedValueOnce(result.targetDir);
    vi.mocked(exportLocalPhotos).mockReturnValueOnce(writing.promise);
    await act(async () => { void exportSingle(); });
    await act(async () => picker.resolve('D:/Old'));
    expect(exportLocalPhotos).toHaveBeenCalledTimes(1);
    expect(album.exportDir).toBe(result.targetDir);
    expect(savePhotoAlbumPref).not.toHaveBeenCalledWith('exportDir', 'D:/Old');
    expect(album.exporting).toBe(true);
    expect(album.exportProgress?.total).toBe(1);
    await act(async () => writing.resolve({ ...result, exported: 1 }));
    expect(album.lastExportResult?.exported).toBe(1);
  });

  it.each(['cancel', 'hide', 'unmount'])('stops pending lookup on %s', async (action) => {
    const directory = Promise.withResolvers<string>();
    vi.mocked(getDefaultExportDir).mockReturnValueOnce(directory.promise);
    await act(async () => { void exportAll(); });
    if (action === 'cancel') await act(album.cancelExport);
    if (action === 'hide') await renderAlbum(false);
    if (action === 'unmount') await act(async () => root.render(null));
    if (action !== 'unmount') expect(album.exporting).toBe(false);
    await act(async () => directory.resolve(action === 'hide' ? '' : result.targetDir));
    expect(pickAlbumDirectory).not.toHaveBeenCalled();
    expect(exportLocalPhotos).not.toHaveBeenCalled();
    expect(savePhotoAlbumPref).not.toHaveBeenCalledWith('exportDir', expect.anything());
  });

  it('keeps a running writer on navigation and aborts it on unmount without a stale toast', async () => {
    const writing = Promise.withResolvers<PhotoAlbumExportResult>();
    vi.mocked(getDefaultExportDir).mockResolvedValueOnce(result.targetDir);
    vi.mocked(exportLocalPhotos).mockReturnValueOnce(writing.promise);
    await act(async () => { void exportAll(); });
    const { signal } = vi.mocked(exportLocalPhotos).mock.calls[0][0];
    await renderAlbum(false);
    await renderAlbum(true);
    expect(signal?.aborted).toBe(false);
    expect(album.exporting).toBe(true);
    await act(async () => root.render(null));
    expect(signal?.aborted).toBe(true);
    await act(async () => writing.resolve({ ...result, cancelled: true }));
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('holds ownership until cancellation settles and ignores late progress on retry', async () => {
    vi.mocked(getDefaultExportDir).mockResolvedValueOnce(result.targetDir);
    const first = Promise.withResolvers<PhotoAlbumExportResult>();
    const next = Promise.withResolvers<PhotoAlbumExportResult>();
    vi.mocked(exportLocalPhotos).mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise);
    await act(async () => { void exportAll(); });
    const previous = vi.mocked(exportLocalPhotos).mock.calls[0][0];
    await act(() => previous.onProgress?.(1, 2, 'first'));
    expect(album.exportProgress).toEqual({ done: 1, total: 2, currentName: 'first' });
    await act(album.cancelExport);
    expect(previous.signal?.aborted).toBe(true);
    await act(async () => { void exportSingle(); });
    expect(exportLocalPhotos).toHaveBeenCalledTimes(1);
    const cancelled = { ...result, cancelled: true, exported: 1 };
    await act(async () => first.resolve(cancelled));
    expect(album.lastExportResult).toEqual(cancelled);
    expect(toast.info).toHaveBeenCalledWith(i18n.t('photoAlbum.exportCancelledToast', { exported: 1, skipped: 0 }));
    expect(album.exportProgress).toBeNull();
    await act(async () => { void exportAll(); });
    const current = vi.mocked(exportLocalPhotos).mock.calls[1][0];
    expect(current.signal?.aborted).toBe(false);
    await act(() => current.onProgress?.(1, 2, 'current'));
    await act(() => previous.onProgress?.(2, 2, 'stale'));
    expect(album.exportProgress?.currentName).toBe('current');
    await act(async () => next.resolve(result));
    expect(album.lastExportResult).toEqual(result);
    expect(album.exportProgress).toBeNull();
    expect(album.exporting).toBe(false);
  });
});

describe('screenshot folder and export ownership', () => {
  beforeEach(async () => {
    await renderAlbum(true);
    await act(async () => album.changeSource('fishing'));
    expect(album.activeFolder?.uid).toBeNull();
  });

  it('keeps source selection exclusive and exports the selected folder afterwards', async () => {
    const fishDir = win32.resolve('D:/Fish');
    const picker = Promise.withResolvers<string>();
    vi.mocked(pickAlbumDirectory).mockReturnValueOnce(picker.promise);
    await act(async () => {
      void album.pickSourceDir();
      void album.pickSourceDir();
      void album.handlePickExportDir();
      void exportAll();
    });
    expect(pickAlbumDirectory).toHaveBeenCalledOnce();
    expect(exportLocalPhotos).not.toHaveBeenCalled();
    expect(album.exportProgress).toBeNull();
    await act(async () => picker.resolve(fishDir));
    expect(album.activeFolder?.directory).toBe(fishDir);
    vi.mocked(getDefaultExportDir).mockResolvedValueOnce(result.targetDir);
    await act(exportAll);
    expect(exportLocalPhotos).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      uid: null, uidDir: fishDir, screenshotDirs: expect.arrayContaining([fishDir]),
    }));
  });

  it('hides a picked empty folder, then restores it on rescan without listing it twice', async () => {
    const selected = win32.resolve('D:/Empty');
    vi.mocked(pickAlbumDirectory).mockResolvedValueOnce(selected);
    readDir.mockImplementation(async (path) => path === selected ? [] : [{ name: 'fish.png', isFile: true }]);
    await act(async () => album.pickSourceDir());
    expect(album.folders.some((item) => item.path === selected)).toBe(false);
    expect(toast.info).toHaveBeenCalledWith(i18n.t('photoAlbum.folderEmpty'));
    readDir.mockClear().mockResolvedValue([{ name: 'new.jpg', isFile: true }]);
    await act(async () => album.runScan());
    expect(album.activeFolder?.directory).toBe(selected);
    expect(album.visibleEntries[0].id).toBe('new.jpg');
    expect(readDir.mock.calls.filter(([path]) => path === selected)).toHaveLength(1);
    readDir.mockResolvedValue([]);
    await act(async () => album.runScan());
    expect(album.folders).toEqual([]);
    expect(album.visibleEntries).toEqual([]);
  });

  it('discards a pending source picker when the page closes', async () => {
    const picker = Promise.withResolvers<string>();
    vi.mocked(pickAlbumDirectory).mockReturnValueOnce(picker.promise);
    await act(async () => { void album.pickSourceDir(); });
    await renderAlbum(false);
    await renderAlbum(true);
    await act(async () => picker.resolve('D:/Old'));
    expect(album.exporting).toBe(false);
    expect(savePhotoAlbumPref).not.toHaveBeenCalledWith('customDir', 'D:/Old');
    expect(album.currentFolder?.key).toBe('default');
  });

  it('rejects the active screenshot directory before saving a new export preference', async () => {
    const directory = album.activeFolder!.directory;
    vi.mocked(pickAlbumDirectory).mockResolvedValueOnce(win32.join(directory, 'copies'));
    await act(exportAll);
    expect(toast.error).toHaveBeenCalledWith(i18n.t('photoAlbum.errorExportInsideGameDir'));
    expect(exportLocalPhotos).not.toHaveBeenCalled();
    expect(savePhotoAlbumPref).not.toHaveBeenCalledWith('exportDir', expect.anything());
  });

  it.each(['picker', 'export'])('ignores late native validation after leaving during %s', async (action) => {
    const validation = Promise.withResolvers<void>();
    vi.mocked(invoke).mockReturnValueOnce(validation.promise);
    vi.mocked(pickAlbumDirectory).mockResolvedValueOnce('D:/Old');
    await act(async () => {
      if (action === 'picker') void album.handlePickExportDir();
      else void exportAll();
    });
    expect(invoke).toHaveBeenCalledWith('check_album_destination', expect.objectContaining({ directory: 'D:/Old' }));
    await renderAlbum(false);
    await renderAlbum(true);
    await act(async () => validation.resolve());
    expect(exportLocalPhotos).not.toHaveBeenCalled();
    expect(savePhotoAlbumPref).not.toHaveBeenCalledWith('exportDir', 'D:/Old');
    expect(album.exporting).toBe(false);
  });
});
