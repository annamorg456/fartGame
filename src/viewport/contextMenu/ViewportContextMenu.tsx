// The viewport right-click menu (B12): a Radix dropdown opened at the cursor, listing the registered providers'
// entries for what was right-clicked. A right-click never changes the selection; a right-drag (orbit pan) opens
// nothing. Disabled entries are placeholders for later batches and show their hint. Entries with children open a
// submenu (P2: "Add reaction…").
import type { ThreeEvent } from '@react-three/fiber';
import { DropdownMenu } from 'radix-ui';
import type { Vector3 } from 'three';
import { editor, useEditor } from '../../app/editorStore.ts';
import type { Id } from '../../document/types.ts';
import { type ContextTargetKind, contextMenuRows } from './registry.ts';

/** Pointer travel (px) above which a right-click is a pan drag, not a click. */
const CLICK_TOLERANCE = 4;

const rightDown = { x: 0, y: 0 };

/** Remembers where the right button went down (the viewport's pointer-down capture), to tell clicks from pans. */
export function trackRightDown(e: { button: number; clientX: number; clientY: number }): void {
  if (e.button !== 2) return;
  rightDown.x = e.clientX;
  rightDown.y = e.clientY;
}

/** Opens the menu for a right-click on a viewport object (R3F `onContextMenu`). */
export function openContextMenu(e: ThreeEvent<MouseEvent>, targetId: Id | null, targetKind: ContextTargetKind): void {
  e.stopPropagation();
  openContextMenuAt(e.nativeEvent, targetId, targetKind, e.point);
}

export function openContextMenuAt(native: MouseEvent, targetId: Id | null, targetKind: ContextTargetKind, point: Vector3 | null): void {
  native.preventDefault();
  const moved = Math.hypot(native.clientX - rightDown.x, native.clientY - rightDown.y);
  if (moved > CLICK_TOLERANCE || editor.get().pick) return;
  editor.openContextMenu({
    x: native.clientX, y: native.clientY, targetId, targetKind, point: point ? [point.x, point.y, point.z] : null,
  });
}

export function ViewportContextMenu() {
  const menu = useEditor((s) => s.contextMenu);
  if (!menu) return null;
  const rows = contextMenuRows({ ...menu, selection: editor.get().selection });
  if (rows.length === 0) return null;

  return (
    <DropdownMenu.Root open modal={false} onOpenChange={(open) => { if (!open) editor.closeContextMenu(); }}>
      <DropdownMenu.Trigger asChild>
        <span aria-hidden style={{ position: 'fixed', left: menu.x, top: menu.y, width: 0, height: 0 }} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu context-menu" align="start" side="bottom" sideOffset={2}
          collisionPadding={8} data-testid="viewport-context-menu" onContextMenu={(e) => e.preventDefault()}>
          {rows.map((row) => 'separator' in row ? (
            <DropdownMenu.Separator key={row.key} className="menu__separator" />
          ) : row.children ? (
            <DropdownMenu.Sub key={row.id}>
              <DropdownMenu.SubTrigger className="menu__item" disabled={row.disabled} title={row.hint}>
                <span className="context-menu__label">{row.label}</span>
                <span className="menu__shortcut">▸</span>
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent className="menu context-menu" sideOffset={2} collisionPadding={8}>
                  {row.children.map((child) => (
                    <DropdownMenu.Item key={child.id} className="menu__item" disabled={child.disabled} title={child.hint}
                      onSelect={() => {
                        editor.closeContextMenu();
                        child.run?.();
                      }}>
                      <span className="context-menu__label">{child.label}</span>
                      {child.hint && <span className="menu__shortcut">{child.hint}</span>}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
          ) : (
            <DropdownMenu.Item
              key={row.id}
              className={row.danger ? 'menu__item menu__item--danger' : 'menu__item'}
              disabled={row.disabled}
              title={row.hint}
              onSelect={() => {
                editor.closeContextMenu();
                row.run?.();
              }}
            >
              <span className="context-menu__label">{row.label}</span>
              {row.disabled && row.hint && <span className="menu__shortcut">{row.hint}</span>}
              {!row.disabled && row.shortcut && <span className="menu__shortcut">{row.shortcut}</span>}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
