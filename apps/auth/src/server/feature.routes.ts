import type { LoginWithPasswordRouteDependencies } from "../features/login-with-password/http/login-with-password.routes";
import { loginWithPasswordRoutes } from "../features/login-with-password/http/login-with-password.routes";
import type { RefreshTokenRouteDependencies } from "../features/refresh-token/http/refresh-token.routes";
import { refreshTokenRoutes } from "../features/refresh-token/http/refresh-token.routes";
import type { LogoutRouteDependencies } from "../features/logout/http/logout.routes";
import { logoutRoutes } from "../features/logout/http/logout.routes";
import type { LogoutAllRouteDependencies } from "../features/logout-all/http/logout-all.routes";
import { logoutAllRoutes } from "../features/logout-all/http/logout-all.routes";
import type { CurrentUserRouteDependencies } from "../features/current-user/http/current-user.routes";
import { currentUserRoutes } from "../features/current-user/http/current-user.routes";
import type { InspectInviteRouteDependencies } from "../features/inspect-invite/http/inspect-invite.routes";
import { inspectInviteRoutes } from "../features/inspect-invite/http/inspect-invite.routes";
import type { AcceptInviteRouteDependencies } from "../features/accept-invite/http/accept-invite.routes";
import { acceptInviteRoutes } from "../features/accept-invite/http/accept-invite.routes";
import type { CreateInviteRouteDependencies } from "../features/create-invite/http/create-invite.routes";
import { createInviteRoutes } from "../features/create-invite/http/create-invite.routes";
import type { ShareLinkRouteDependencies } from "../features/share-link/http/share-link.routes";
import { shareLinkRoutes } from "../features/share-link/http/share-link.routes";
import type { AccessKeyRouteDependencies } from "../features/access-keys/http/access-keys.routes";
import { accessKeyRoutes } from "../features/access-keys/http/access-keys.routes";
import type { ComputerScreenRouteDependencies } from "../features/computer-screen/http/computer-screen.routes";
import { computerScreenRoutes } from "../features/computer-screen/http/computer-screen.routes";
import type { ComputerPowerRouteDependencies } from "../features/computer-power/http/computer-power.routes";
import { computerPowerRoutes } from "../features/computer-power/http/computer-power.routes";
import type { MachinePairingRouteDependencies } from "../features/machine-pairing/http/machine-pairing.routes";
import { machinePairingRoutes } from "../features/machine-pairing/http/machine-pairing.routes";
import type { AuthRoute } from "./routes";

/** As dependências das operações de feature já migradas para o Fastify. */
export type AuthFeatureDependencies = LoginWithPasswordRouteDependencies &
  RefreshTokenRouteDependencies &
  LogoutRouteDependencies &
  LogoutAllRouteDependencies &
  CurrentUserRouteDependencies &
  InspectInviteRouteDependencies &
  AcceptInviteRouteDependencies &
  CreateInviteRouteDependencies &
  ShareLinkRouteDependencies &
  AccessKeyRouteDependencies &
  ComputerScreenRouteDependencies &
  ComputerPowerRouteDependencies &
  MachinePairingRouteDependencies;

/**
 * A tabela das rotas de feature, montada a partir das declarações de cada
 * feature. O proxy e a chave de dispositivo têm escopo próprio no servidor
 * Fastify (`proxy.routes.ts`).
 */
export function authFeatureRoutes(dependencies: AuthFeatureDependencies): AuthRoute[] {
  return [
    ...loginWithPasswordRoutes(dependencies),
    ...refreshTokenRoutes(dependencies),
    ...logoutRoutes(dependencies),
    ...logoutAllRoutes(dependencies),
    ...currentUserRoutes(dependencies),
    ...inspectInviteRoutes(dependencies),
    ...acceptInviteRoutes(dependencies),
    ...createInviteRoutes(dependencies),
    ...shareLinkRoutes(dependencies),
    ...accessKeyRoutes(dependencies),
    ...computerScreenRoutes(dependencies),
    ...computerPowerRoutes(dependencies),
    ...machinePairingRoutes(dependencies),
  ];
}
