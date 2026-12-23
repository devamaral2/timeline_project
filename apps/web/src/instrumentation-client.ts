import { z } from "zod";

/*
 * Roda no navegador antes do codigo do app. O zod, ao montar um esquema, testa se pode gerar codigo (`new Function`); a regra
 * de scripts da pagina nao deixa, e mesmo com o erro engolido o navegador mandaria um aviso em toda pagina. Sem a tentativa,
 * ele valida do mesmo jeito. Tem de vir antes dos esquemas, que sao montados quando o modulo deles carrega.
 */
z.config({ jitless: true });
