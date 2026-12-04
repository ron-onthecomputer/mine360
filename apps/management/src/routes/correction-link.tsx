import { Navigate, useParams } from "react-router";

// Route module: notification links (/corrections/{id}) open the correction in Project control.
export function Component() {
  const { correctionId = "" } = useParams();
  return <Navigate replace to={`/project-control?correction=${encodeURIComponent(correctionId)}#corrections`} />;
}
