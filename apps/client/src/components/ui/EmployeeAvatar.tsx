import React, { useState, useEffect } from 'react';

interface EmployeeAvatarProps {
  src?: string | null;
  name?: string;
  category?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  onClick?: () => void;
  title?: string;
}

const SIZE_CLASSES: Record<NonNullable<EmployeeAvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base',
  xl: 'w-16 h-16 text-2xl',
};

export const EmployeeAvatar: React.FC<EmployeeAvatarProps> = ({
  src,
  name = 'M',
  category,
  size = 'sm',
  className = '',
  onClick,
  title,
}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  const initial = name.trim() ? name.trim().charAt(0).toUpperCase() : 'M';
  const bgClass =
    category === 'STAFF'
      ? 'bg-purple-700'
      : category === 'SPECIAL' || category === 'INSTITUTIONAL' || category === 'CORP'
      ? 'bg-amber-600'
      : 'bg-navy-800';

  const sizeClass = SIZE_CLASSES[size];
  const interactiveClass = onClick ? 'cursor-pointer hover:ring-2 hover:ring-primary/50 transition-all' : '';

  if (src && !imgError) {
    return (
      <img
        src={src}
        alt={name}
        title={title}
        onClick={onClick}
        onError={() => setImgError(true)}
        className={`${sizeClass} rounded-full object-cover flex-shrink-0 border border-slate-200 shadow-2xs bg-slate-100 ${interactiveClass} ${className}`}
      />
    );
  }

  return (
    <div
      title={title}
      onClick={onClick}
      className={`${sizeClass} rounded-full flex items-center justify-center font-bold uppercase flex-shrink-0 text-white shadow-2xs ${bgClass} ${interactiveClass} ${className}`}
    >
      {initial}
    </div>
  );
};
