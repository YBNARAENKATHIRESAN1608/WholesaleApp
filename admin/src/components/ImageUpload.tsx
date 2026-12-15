import { useId, useState, type DragEvent } from "react";
import { Icon } from "./Icon";

/** The browser's pre-check is for speed only: the server looks at every photo again (T-02-45). */
export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";
const PHOTO_TYPES: ReadonlySet<string> = new Set(PHOTO_ACCEPT.split(","));
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export const notAPhoto = (name: string) => `${name} is not a JPEG, PNG or WebP photo.`;
export const photoTooBig = (name: string) => `${name} is larger than 8 MB. Choose a smaller photo.`;

/** The reason a file cannot be a product photo, in the words the owner sees, or null when it can. */
export function photoProblem(file: File): string | null {
  if (!PHOTO_TYPES.has(file.type)) return notAPhoto(file.name);
  if (file.size > MAX_PHOTO_BYTES) return photoTooBig(file.name);
  return null;
}

export interface PickedFiles {
  /** Photos that passed the pre-check and fit in the free slots, in the order chosen. */
  accepted: File[];
  /** One message per refused file (wrong type or too big). */
  refused: string[];
  /** Good photos left out because there was no room for them. */
  skipped: number;
}

interface ImageUploadProps {
  /** How many more photos fit. */
  remaining: number;
  onFiles: (picked: PickedFiles) => void;
  disabled?: boolean;
  /** The most photos one choice can hand over (default 5). One means the picker takes a single file. */
  maxFiles?: number;
}

const DEFAULT_MAX_FILES = 5;

/**
 * The "Add photo" tile (ADM-02): a labelled file picker that also takes dropped files. It is a real
 * <label> around a real file input, so the keyboard works without any extra handling.
 */
export function ImageUpload({
  remaining,
  onFiles,
  disabled = false,
  maxFiles = DEFAULT_MAX_FILES,
}: ImageUploadProps) {
  const [dragging, setDragging] = useState(false);
  const inputId = useId();

  function pick(files: File[]) {
    if (files.length === 0) return;
    const refused: string[] = [];
    const good: File[] = [];
    for (const file of files) {
      const problem = photoProblem(file);
      if (problem) refused.push(problem);
      else good.push(file);
    }
    const room = Math.max(0, Math.min(remaining, maxFiles));
    onFiles({ accepted: good.slice(0, room), refused, skipped: Math.max(0, good.length - room) });
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    if (!disabled) pick(Array.from(event.dataTransfer.files));
  }

  return (
    <label
      htmlFor={inputId}
      className={`add-tile${dragging ? " is-dragging" : ""}${disabled ? " is-disabled" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <input
        id={inputId}
        type="file"
        className="visually-hidden"
        accept={PHOTO_ACCEPT}
        multiple={maxFiles > 1}
        disabled={disabled}
        onChange={(event) => {
          pick(Array.from(event.target.files ?? []));
          // Choosing the same file again must still count as a choice.
          event.target.value = "";
        }}
      />
      <Icon name="plus" />
      <span>Add photo</span>
    </label>
  );
}
