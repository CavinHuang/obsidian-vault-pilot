import { setIcon } from "obsidian";
import React, { useEffect, useRef } from "react";

interface IconProps {
  name: string;
  size?: number;
  className?: string;
}

export const Icon: React.FC<IconProps> = ({ name, size = 15, className = "" }) => {
  const ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.empty();
    setIcon(el, name);
    const svg = el.querySelector("svg");
    if (svg) {
      svg.setAttribute("width", String(size));
      svg.setAttribute("height", String(size));
      svg.style.width = `${size}px`;
      svg.style.height = `${size}px`;
    }
  }, [name, size]);

  return (
    <span
      ref={ref}
      className={`vp-svg-icon ${className}`.trim()}
      aria-hidden="true"
    />
  );
};
