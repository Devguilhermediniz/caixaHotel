import { Router } from "express";
import { z } from "zod";
import {
  encerrarSessaoEEntregar,
  conferirRecebimento,
  validarTransferencia,
} from "../services/transferenciaService";
import { RegraNegocioError } from "../utils/helpers";

export const transferenciaRouter = Router();

// ---------------------------------------------------------------------
// POST /sessoes/:id/encerrar
// ETAPA 1 - ENTREGA: assinatura do lider do turno que esta saindo.
// O sistema calcula o valorEsperado e cria a TransferenciaCaixa em
// status AGUARDANDO_CONFERENCIA. Ainda nao ha apontamento de culpa.
// ---------------------------------------------------------------------
const encerrarSchema = z.object({
  valorContadoEntrega: z.number().nonnegative(),
  liderEntregaId: z.string().uuid(),
});

transferenciaRouter.post("/sessoes/:id/encerrar", async (req, res, next) => {
  try {
    const body = encerrarSchema.parse(req.body);
    const resultado = await encerrarSessaoEEntregar({
      sessaoCaixaId: req.params.id,
      ...body,
    });
    res.status(201).json(resultado);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------
// POST /transferencias/:id/conferir
// ETAPA 2 - CONFERENCIA: assinatura do lider do turno que esta entrando.
// Calcula diferenca = valorContadoRecebimento - valorEsperado.
// Se diferente de zero, gera Ocorrencia atribuida ao turno ANTERIOR
// e dispara os apontamentos individuais de auditoria.
// ---------------------------------------------------------------------
const conferirSchema = z.object({
  valorContadoRecebimento: z.number().nonnegative(),
  liderRecebimentoId: z.string().uuid(),
});

transferenciaRouter.post("/transferencias/:id/conferir", async (req, res, next) => {
  try {
    const body = conferirSchema.parse(req.body);
    const resultado = await conferirRecebimento({
      transferenciaId: req.params.id,
      ...body,
    });
    res.json(resultado);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------
// POST /transferencias/:id/validar
// ETAPA 3 - VALIDACAO: assinatura do supervisor.
// Cria a nova SessaoCaixa (posse do caixa pelo proximo turno) e, se
// houver ocorrencia pendente, registra a decisao do supervisor:
//   NOVO_SALDO_BASE | REPOSICAO_SUPERVISOR
// ---------------------------------------------------------------------
const validarSchema = z.object({
  supervisorId: z.string().uuid(),
  proximoTurnoDefinicaoId: z.string().uuid(),
  proximaData: z.coerce.date(),
  decisaoOcorrencia: z.enum(["NOVO_SALDO_BASE", "REPOSICAO_SUPERVISOR"]).optional(),
  justificativa: z.string().optional(),
});

transferenciaRouter.post("/transferencias/:id/validar", async (req, res, next) => {
  try {
    const body = validarSchema.parse(req.body);
    const resultado = await validarTransferencia({
      transferenciaId: req.params.id,
      ...body,
    });
    res.json(resultado);
  } catch (err) {
    next(err);
  }
});

transferenciaRouter.use((err: any, _req: any, res: any, next: any) => {
  if (err instanceof RegraNegocioError) {
    return res.status(400).json({ erro: err.message });
  }
  next(err);
});
