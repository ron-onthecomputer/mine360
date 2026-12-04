import { Navigate, useParams } from "react-router";

// Route module: notification links (/corrections/{id}) open the correction in its list.
export function Component() {
  const { correctionId = "" } = useParams();
  return <Navigate replace to={`/more/corrections?id=${encodeURIComponent(correctionId)}`} />;
}
