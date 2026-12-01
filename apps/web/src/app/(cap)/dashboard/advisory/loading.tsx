import { PekuloSkeleton } from "@pekulo/ui";

// Same single-column shape as the loaded memo (title, notice, text blocks).
export default function AdvisoryLoading() {
  return (
    <div
      className="font_body"
      role="status"
      aria-label="Chargement de l'analyse"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 16,
        padding: "8px 4px 0",
        width: "100%",
        maxWidth: 720,
      }}
    >
      <PekuloSkeleton width="45%" height={28} />
      <PekuloSkeleton width="25%" height={14} />
      <div style={{ height: 24 }} />
      <PekuloSkeleton width="20%" height={18} />
      <PekuloSkeleton lines={3} height={14} />
      <div style={{ height: 24 }} />
      <PekuloSkeleton width="30%" height={18} />
      <PekuloSkeleton lines={4} height={14} />
    </div>
  );
}
