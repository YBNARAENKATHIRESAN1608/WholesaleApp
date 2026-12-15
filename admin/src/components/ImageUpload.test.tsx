import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ImageUpload, type PickedFiles } from "./ImageUpload";

function photo(name: string, type = "image/jpeg", size = 1024): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function setup(remaining = 5, disabled = false) {
  const onFiles = vi.fn<(picked: PickedFiles) => void>();
  render(<ImageUpload remaining={remaining} onFiles={onFiles} disabled={disabled} />);
  return { onFiles, input: screen.getByLabelText("Add photo") as HTMLInputElement };
}

describe("ImageUpload", () => {
  it("is a labelled file picker for JPEG, PNG and WebP that takes several files", () => {
    const { input } = setup();
    expect(input).toHaveAttribute("type", "file");
    expect(input).toHaveAttribute("accept", "image/jpeg,image/png,image/webp");
    expect(input).toHaveAttribute("multiple");
    expect(screen.getByText("Add photo")).toBeVisible();
  });

  it("can be reached and used with the keyboard", async () => {
    const user = userEvent.setup();
    const { input } = setup();
    await user.tab();
    expect(input).toHaveFocus();
  });

  it("hands over the chosen photos in order", async () => {
    const user = userEvent.setup();
    const { onFiles, input } = setup();
    const files = [photo("a.jpg"), photo("b.png", "image/png"), photo("c.webp", "image/webp")];
    await user.upload(input, files);
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0][0]).toEqual({ accepted: files, refused: [], skipped: 0 });
  });

  it("refuses a GIF and a file over 8 MB with a message each, and still passes the good ones", async () => {
    // The picker filters by type itself; a dropped or renamed file can still get past it.
    const user = userEvent.setup({ applyAccept: false });
    const { onFiles, input } = setup();
    const good = photo("ok.jpg");
    await user.upload(input, [photo("fun.gif", "image/gif"), good, photo("huge.jpg", "image/jpeg", 9 * 1024 * 1024)]);
    expect(onFiles.mock.calls[0][0]).toEqual({
      accepted: [good],
      refused: ["fun.gif is not a JPEG, PNG or WebP photo.", "huge.jpg is larger than 8 MB. Choose a smaller photo."],
      skipped: 0,
    });
  });

  it("takes a photo of exactly 8 MB", async () => {
    const user = userEvent.setup();
    const { onFiles, input } = setup();
    const edge = photo("edge.jpg", "image/jpeg", 8 * 1024 * 1024);
    await user.upload(input, edge);
    expect(onFiles.mock.calls[0][0].accepted).toEqual([edge]);
  });

  it("keeps only as many photos as there is room for and counts the rest as skipped", async () => {
    const user = userEvent.setup();
    const { onFiles, input } = setup(2);
    const files = [photo("1.jpg"), photo("2.jpg"), photo("3.jpg"), photo("4.jpg"), photo("5.jpg")];
    await user.upload(input, files);
    expect(onFiles.mock.calls[0][0]).toEqual({ accepted: files.slice(0, 2), refused: [], skipped: 3 });
  });

  it("with maxFiles 1 takes a single file: no multiple picker, and extra dropped files are skipped", () => {
    const onFiles = vi.fn<(picked: PickedFiles) => void>();
    render(<ImageUpload remaining={5} maxFiles={1} onFiles={onFiles} />);
    expect(screen.getByLabelText("Add photo")).not.toHaveAttribute("multiple");

    const tile = screen.getByText("Add photo").closest("label") as HTMLElement;
    const first = photo("one.jpg");
    fireEvent.drop(tile, { dataTransfer: { files: [first, photo("two.jpg")] } });
    expect(onFiles.mock.calls[0][0]).toEqual({ accepted: [first], refused: [], skipped: 1 });
  });

  it("accepts photos dropped on the tile", () => {
    const { onFiles } = setup();
    const tile = screen.getByText("Add photo").closest("label") as HTMLElement;
    const dropped = photo("drop.png", "image/png");
    fireEvent.dragOver(tile, { dataTransfer: { files: [dropped] } });
    expect(tile).toHaveClass("is-dragging");
    fireEvent.drop(tile, { dataTransfer: { files: [dropped] } });
    expect(tile).not.toHaveClass("is-dragging");
    expect(onFiles.mock.calls[0][0].accepted).toEqual([dropped]);
  });

  it("does nothing while disabled", () => {
    const { onFiles, input } = setup(5, true);
    expect(input).toBeDisabled();
    const tile = screen.getByText("Add photo").closest("label") as HTMLElement;
    fireEvent.drop(tile, { dataTransfer: { files: [photo("drop.jpg")] } });
    expect(onFiles).not.toHaveBeenCalled();
  });
});
