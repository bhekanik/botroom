import { cn } from '@/lib';
import { CARD_ALLOW, CARD_SANDBOX } from './html-card-frame';

export function CardFrame({
  src,
  title,
  className,
  frameRef,
  height,
}: {
  src: string;
  title: string;
  className?: string;
  frameRef?: React.RefObject<HTMLIFrameElement | null>;
  height?: number;
}) {
  return (
    <iframe
      ref={frameRef}
      src={src}
      title={title}
      sandbox={CARD_SANDBOX}
      allow={CARD_ALLOW}
      referrerPolicy="no-referrer"
      loading="lazy"
      data-html-frame=""
      className={cn('block w-full border-0 bg-transparent [color-scheme:normal]', className)}
      style={height === undefined ? undefined : { height }}
    />
  );
}
