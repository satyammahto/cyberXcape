import React, { useEffect, useState } from 'react';

interface CrestProps {
  customUrl?: string | null;
  className?: string;
}

export const CollegeCrest: React.FC<CrestProps> = ({ customUrl, className = 'w-11 h-11' }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [customUrl]);

  if (customUrl && !imgFailed) {
    return (
      <div
        className={`${className} rounded-lg bg-[#09110D]/90 border border-[#22C55E]/25 p-1 flex items-center justify-center overflow-hidden shrink-0`}
        title="St. John College of Engineering and Management"
      >
        <img
          src={customUrl}
          alt="St. John College of Engineering and Management"
          className="w-full h-full object-contain"
          onError={() => setImgFailed(true)}
        />
      </div>
    );
  }

  return (
    <div
      className={`${className} rounded-lg bg-[#09110D]/90 border border-[#22C55E]/30 p-1.5 flex items-center justify-center shrink-0`}
      title="St. John College of Engineering and Management"
      aria-label="St. John College of Engineering and Management"
    >
      <svg viewBox="0 0 40 40" className="w-full h-full" fill="none" role="img" aria-label="College Crest">
        <path
          d="M20 4L33 9.5V19.5C33 27.6 27.4 34.4 20 36.5C12.6 34.4 7 27.6 7 19.5V9.5L20 4Z"
          stroke="#22C55E"
          strokeWidth="1.8"
          fill="#0F1F16"
        />
        <path d="M20 11V28M14 16H26M16 22H24" stroke="#86EFAC" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </div>
  );
};

export const SpcaCrest: React.FC<CrestProps> = ({ customUrl, className = 'w-11 h-11' }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [customUrl]);

  if (customUrl && !imgFailed) {
    return (
      <div
        className={`${className} rounded-lg bg-[#09110D]/90 border border-[#22C55E]/25 p-1 flex items-center justify-center overflow-hidden shrink-0`}
        title="Department of Computer Engineering & SPCA"
      >
        <img
          src={customUrl}
          alt="Department of Computer Engineering & SPCA"
          className="w-full h-full object-contain"
          onError={() => setImgFailed(true)}
        />
      </div>
    );
  }

  return (
    <div
      className={`${className} rounded-lg bg-[#09110D]/90 border border-[#22C55E]/30 p-1.5 flex items-center justify-center shrink-0`}
      title="Department of Computer Engineering & SPCA"
      aria-label="Department of Computer Engineering & SPCA"
    >
      <svg viewBox="0 0 40 40" className="w-full h-full" fill="none" role="img" aria-label="SPCA Crest">
        <polygon
          points="20,4 34,12 34,28 20,36 6,28 6,12"
          stroke="#4ADE80"
          strokeWidth="1.8"
          fill="#0F1F16"
        />
        <circle cx="20" cy="20" r="6" stroke="#86EFAC" strokeWidth="1.6" />
        <circle cx="20" cy="20" r="2" fill="#22C55E" />
      </svg>
    </div>
  );
};
