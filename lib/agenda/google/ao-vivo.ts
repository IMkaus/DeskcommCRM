import { createAdminClient } from "@/lib/supabase/admin";
import type { GoogleAoVivo } from "@/lib/api/handlers/types";

import { conferirIntervaloNoGoogle } from "./livre-no-google";
import { reconcileAppointment } from "./sync-executor";

/**
 * A fábrica da integração ao vivo. `depois` é o que muda entre quem chama: a rota do Next passa
 * `after`; o worker da IA passa uma função que só dispara a tarefa.
 *
 * O cliente do banco nasce DENTRO de cada operação (service-role): quem a usa não precisa dele,
 * e o handler continua filtrando `organization_id` em tudo que lê.
 */
export function googleAoVivo(depois: GoogleAoVivo["depois"]): GoogleAoVivo {
  return {
    depois,
    conferir: (args) => conferirIntervaloNoGoogle({ admin: createAdminClient(), ...args }),
    empurrar: (organizationId, appointmentId) =>
      reconcileAppointment(createAdminClient(), organizationId, appointmentId),
  };
}
