export type MangaChapter = {
  id: string;
  chapter: string;
  title: string;
  language: string;
  pages?: number;
  // English copy of the same chapter number, kept so a dead Arabic chapter can
  // redirect to a working copy instead of showing broken pages.
  fallbackId?: string;
};

export type ChapterPage = {
  url: string;
};
