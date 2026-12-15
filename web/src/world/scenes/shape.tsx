import type { ReactNode } from 'react';

export type ShapeProps = {
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
  z?: number;
  radius?: string | number;
  children?: ReactNode;
};

export function Shape({ name, left, top, width, height, z, radius, children }: ShapeProps) {
  return (
    <div
      aria-hidden="true"
      data-part={name}
      className={`ws ws-${name}`}
      style={{
        left: Math.round(left),
        top: Math.round(top),
        width: Math.round(width),
        height: Math.round(height),
        zIndex: z,
        borderRadius: typeof radius === 'number' ? Math.round(radius) : radius,
      }}
    >
      {children}
    </div>
  );
}
