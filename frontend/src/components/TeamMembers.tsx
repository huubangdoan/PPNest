export interface TeamMember {
  name: string;
  studentId: string;
  role?: string;
}

export const TEAM_MEMBERS: TeamMember[] = [
  { name: "Đoàn Hữu Bằng", studentId: "ITDSIU24005", role: "Nhóm trưởng" },
  { name: "Phạm Như Nguyên Trung", studentId: "ITCSIU24091" },
  { name: "Nguyễn Quỳnh Anh", studentId: "ITCSIU24005" },
  { name: "Vũ Đức Thiên Ân", studentId: "ITDSIU24002" },
  { name: "Lê Nguyễn Hồ Minh", studentId: "ITITSB24008" },
];

export function TeamMembers({ variant }: { variant: "rail" | "panel" }) {
  const list = (
    <ul className={variant === "panel" ? "team-grid" : undefined}>
      {TEAM_MEMBERS.map((member) => (
        <li key={member.studentId}>
          <strong>{member.name}</strong>
          <span>
            {member.studentId}
            {member.role ? ` · ${member.role}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );

  if (variant === "rail") {
    return (
      <div className="rail-team" role="region" aria-label="Thành viên nhóm">
        <h2>Thành viên nhóm</h2>
        {list}
      </div>
    );
  }

  return (
    <footer className="panel team-panel" aria-label="Thành viên nhóm">
      <h2>Thành viên nhóm</h2>
      {list}
    </footer>
  );
}
