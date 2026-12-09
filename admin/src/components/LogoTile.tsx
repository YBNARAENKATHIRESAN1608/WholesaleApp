import { Icon } from "./Icon";

/** The gradient brand mark: icon only, never behind text (D-15). 48px on sign-in, 32px in the sidebar. */
export function LogoTile({ size = 48 }: { size?: 32 | 48 }) {
  return (
    <div className={`logo-tile logo-tile-${size}`} aria-hidden="true">
      <Icon name="lock" />
    </div>
  );
}
