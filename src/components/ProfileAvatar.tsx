import { useEffect, useState } from 'react';
import { STORAGE_BUCKETS, supabase } from '../lib/supabase';
import { Avatar } from './ui';
import { cx } from './ui-utils';

export default function ProfileAvatar({
  name,
  path,
  preview,
  className,
}: {
  name: string;
  path?: string | null;
  preview?: string | null;
  className?: string;
}) {
  const [signedImage, setSignedImage] = useState<{ path: string; url: string | null } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const signedUrl = path && signedImage?.path === path ? signedImage.url : null;
  const src = preview ?? signedUrl;

  useEffect(() => {
    if (!path || preview) return;

    let cancelled = false;
    supabase.storage.from(STORAGE_BUCKETS.profileAvatars).createSignedUrl(path, 3600)
      .then(({ data, error }) => {
        if (!cancelled) setSignedImage({ path, url: error ? null : data?.signedUrl ?? null });
      })
      .catch(() => {
        if (!cancelled) setSignedImage({ path, url: null });
      });
    return () => {
      cancelled = true;
    };
  }, [path, preview]);

  if (!src || failedSrc === src) return <Avatar name={name} className={className} />;
  return (
    <img
      src={src}
      alt={`${name}'s profile`}
      className={cx('inline-flex shrink-0 rounded-full object-cover', className)}
      onError={() => setFailedSrc(src)}
    />
  );
}
