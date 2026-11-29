export type WorkImage = {
  id: string;
  type: "image";
  src: string;
  alt: string;
};

export type WorkVideo = {
  id: string;
  type: "video";
  src: string;
  preview?: string;
  poster: string;
  alt: string;
};

export type WorkItem = WorkImage | WorkVideo;
