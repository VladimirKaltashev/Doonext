"use client";

import { useEffect, useRef, type ReactNode } from "react";

export function TaskGestures({
  children,
  className,
  menu,
  mark,
  marked,
  en,
}: {
  children: ReactNode;
  className: string;
  menu: () => void;
  mark?: () => void;
  marked: boolean;
  en: boolean;
}) {
  const start = useRef<{ x: number; y: number; timer: number } | null>(null);
  const consumed = useRef(false);
  useEffect(() => () => window.clearTimeout(start.current?.timer), []);
  function reset(node: HTMLDivElement) {
    window.clearTimeout(start.current?.timer);
    start.current = null;
    node.style.transform = "";
    node.removeAttribute("data-direction");
  }
  return (
    <div className="gesture-wrap">
      <div
        className={className}
        data-right={
          marked ? (en ? "Unmark" : "Снять") : en ? "Focus" : "В фокус"
        }
        data-left={en ? "Actions" : "Действия"}
        onContextMenu={(e) => {
          e.preventDefault();
          reset(e.currentTarget);
          menu();
        }}
        onPointerDown={(e) => {
          consumed.current = false;
          if (e.pointerType === "mouse" || !e.isPrimary) return;
          const node = e.currentTarget;
          start.current = {
            x: e.clientX,
            y: e.clientY,
            timer: window.setTimeout(() => {
              consumed.current = true;
              reset(node);
              menu();
            }, 450),
          };
        }}
        onPointerCancel={(e) => reset(e.currentTarget)}
        onPointerMove={(e) => {
          const p = start.current;
          if (!p) return;
          const dx = e.clientX - p.x,
            dy = e.clientY - p.y;
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return;
          window.clearTimeout(p.timer);
          if (Math.abs(dy) > Math.abs(dx)) return reset(e.currentTarget);
          consumed.current = true;
          if (dx > 0 && !mark) return;
          e.currentTarget.dataset.direction = dx < 0 ? "left" : "right";
          e.currentTarget.style.transform =
            "translateX(" + Math.max(-88, Math.min(88, dx)) + "px)";
        }}
        onPointerUp={(e) => {
          const p = start.current;
          reset(e.currentTarget);
          if (!p) return;
          const dx = e.clientX - p.x;
          if (Math.abs(dx) < 60 || Math.abs(e.clientY - p.y) > Math.abs(dx))
            return;
          consumed.current = true;
          if (dx < 0) menu();
          else mark?.();
        }}
        onClickCapture={(e) => {
          if (consumed.current && e.detail) {
            e.preventDefault();
            e.stopPropagation();
          }
          consumed.current = false;
        }}
      >
        {children}
      </div>
    </div>
  );
}
