import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { MESSAGES } from "../../auth/AuthProvider";
import { AuthImage } from "../../components/AuthImage";
import { Badge } from "../../components/Badge";
import { Callout } from "../../components/Callout";
import { useConfirm } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import { ImageUpload, notAPhoto, photoTooBig, type PickedFiles } from "../../components/ImageUpload";
import { Spinner } from "../../components/Spinner";
import { useToast } from "../../components/Toast";
import { ApiError } from "../../lib/api";
import {
  deleteImage,
  productKeys,
  putProductImages,
  reorderImages,
  setProductImages,
  uploadImage,
  type ProductDetailAdminOut,
  type ProductImageOut,
} from "./api";

const MAX_PHOTOS = 5;

const COPY = {
  tooMany: "A product can have up to 5 photos.",
  reorderFailed: "We could not save the new photo order. Nothing was changed. Try again in a moment.",
  removeFailed: "We could not remove the photo. Nothing was changed. Try again in a moment.",
} as const;

/** The per-file message for a photo the server refused or could not be reached for. */
function uploadMessage(error: unknown, name: string): string {
  if (error instanceof ApiError) {
    if (error.status === 415 || error.code === "unsupported_image") return notAPhoto(name);
    if (error.status === 413 || error.code === "image_too_large") return photoTooBig(name);
    if (error.status === 409 && error.code === "too_many_images") return COPY.tooMany;
    if (error.code === "network_error") return `${name} was not added. ${MESSAGES.network}`;
  }
  return `${name} was not added. Something went wrong. Try again in a moment.`;
}

type MoveAction = "earlier" | "later";

/** Up to five photos of one product: add, move earlier or later, remove (CAT-06, D-05). Edit page only. */
export function PhotosCard({ product }: { product: ProductDetailAdminOut }) {
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const refocus = useRef<{ id: string; action: MoveAction } | null>(null);

  const [uploading, setUploading] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState("");

  const images = useMemo(
    () => [...product.images].sort((a, b) => a.sort_order - b.sort_order),
    [product.images],
  );
  const full = images.length >= MAX_PHOTOS;
  const productId = product.id;

  // After a move the photo's button is in a new place; keep the keyboard on it (or on its twin when
  // it has reached an end and that button is now disabled).
  useEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    const find = (action: MoveAction) =>
      document.querySelector<HTMLButtonElement>(`[data-photo-id="${target.id}"][data-action="${action}"]`);
    const wanted = find(target.action);
    const fallback = find(target.action === "earlier" ? "later" : "earlier");
    (wanted && !wanted.disabled ? wanted : fallback)?.focus();
  }, [images]);

  function currentImages(): ProductImageOut[] {
    return queryClient.getQueryData<ProductDetailAdminOut>(productKeys.detail(productId))?.images ?? images;
  }

  async function addFiles(picked: PickedFiles) {
    const failures = [...picked.refused];
    setProblems(failures);
    if (picked.skipped > 0) {
      toast.warning(
        `${picked.skipped} ${picked.skipped === 1 ? "photo was" : "photos were"} not added. A product can have up to 5.`,
      );
    }
    // One at a time: each photo is resized by the server, and the order they were chosen in is kept.
    for (const file of picked.accepted) {
      setUploading(file.name);
      try {
        const image = await uploadImage(productId, file);
        void setProductImages(queryClient, productId, [...currentImages(), image]);
        toast.success("Photo added.");
      } catch (error) {
        failures.push(uploadMessage(error, file.name));
        setProblems([...failures]);
      }
    }
    setUploading(null);
  }

  async function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (busy || uploading !== null || target < 0 || target >= images.length) return;
    const previous = images;
    const reordered = [...images];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    const moved = reordered[target];
    refocus.current = { id: moved.id, action: delta < 0 ? "earlier" : "later" };

    // Optimistic: the new order shows at once, and goes back if the server does not accept it.
    setBusy(true);
    putProductImages(
      queryClient,
      productId,
      reordered.map((image, position) => ({ ...image, sort_order: position })),
    );
    try {
      const saved = await reorderImages(
        productId,
        reordered.map((image) => image.id),
      );
      void setProductImages(queryClient, productId, saved);
      setAnnouncement(`Photo moved to position ${target + 1} of ${images.length}`);
    } catch {
      putProductImages(queryClient, productId, previous);
      toast.error(COPY.reorderFailed);
    } finally {
      setBusy(false);
    }
  }

  async function remove(index: number) {
    const image = images[index];
    if (!image || busy || uploading !== null) return;
    const ok = await confirm({
      title: "Remove this photo?",
      body: "It will be deleted from this product. This cannot be undone.",
      confirmLabel: "Remove photo",
      cancelLabel: "Keep photo",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteImage(productId, image.id);
      void setProductImages(
        queryClient,
        productId,
        currentImages().filter((other) => other.id !== image.id),
      );
      toast.success("Photo removed.");
      // The button that had focus is gone; keep the keyboard in this card.
      headingRef.current?.focus();
    } catch {
      toast.error(COPY.removeFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card side-card" aria-labelledby="photos-card-title">
      <h2 id="photos-card-title" ref={headingRef} tabIndex={-1}>
        Photos
      </h2>

      <ul className="photo-grid">
        {images.length === 0 ? (
          <li className="photo-tile">
            <AuthImage imageId={null} size="thumb" alt="" icon={product.icon} px={112} />
          </li>
        ) : (
          images.map((image, index) => (
            <li key={image.id} className="photo-tile">
              <AuthImage imageId={image.id} size="thumb" alt={`Photo ${index + 1}`} icon={product.icon} px={112} />
              {index === 0 ? (
                <span className="photo-main">
                  <Badge tone="accent">Main photo</Badge>
                </span>
              ) : null}
              <div className="photo-actions">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Move photo ${index + 1} earlier`}
                  data-photo-id={image.id}
                  data-action="earlier"
                  disabled={index === 0 || uploading !== null}
                  onClick={() => void move(index, -1)}
                >
                  <Icon name="arrow-left" />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Move photo ${index + 1} later`}
                  data-photo-id={image.id}
                  data-action="later"
                  disabled={index === images.length - 1 || uploading !== null}
                  onClick={() => void move(index, 1)}
                >
                  <Icon name="arrow-right" />
                </button>
                <button
                  type="button"
                  className="icon-button icon-button-danger"
                  aria-label={`Remove photo ${index + 1}`}
                  disabled={uploading !== null}
                  onClick={() => void remove(index)}
                >
                  <Icon name="trash" />
                </button>
              </div>
            </li>
          ))
        )}
        {uploading !== null ? (
          <li className="photo-tile">
            <span className="photo-uploading" role="status">
              <Spinner />
              Uploading…
            </span>
          </li>
        ) : null}
        {full ? null : (
          <li className="photo-tile">
            <ImageUpload
              remaining={MAX_PHOTOS - images.length}
              disabled={uploading !== null}
              onFiles={(picked) => void addFiles(picked)}
            />
          </li>
        )}
      </ul>

      {images.length === 0 ? (
        <p className="text-small text-muted">No photos yet. Retailers see a placeholder until you add one.</p>
      ) : null}
      {full ? <p className="text-small">You have added the maximum of {MAX_PHOTOS} photos.</p> : null}
      <p className="text-small text-muted">
        JPEG, PNG or WebP, up to 8 MB each. The first photo is the main one retailers see.
      </p>
      <p className="text-small">
        {images.length} of {MAX_PHOTOS} photos
      </p>

      {problems.length > 0 ? (
        <Callout tone="danger" role="alert">
          <ul className="photo-problems">
            {problems.map((message, index) => (
              <li key={`${index}-${message}`}>{message}</li>
            ))}
          </ul>
        </Callout>
      ) : null}
      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>
    </section>
  );
}
