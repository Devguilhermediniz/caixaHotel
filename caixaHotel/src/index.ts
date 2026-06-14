import express from "express";
import { ZodError } from "zod";
import { sessaoRouter } from "./routes/sessaoRoutes";
import { transferenciaRouter } from "./routes/transferenciaRoutes";
import { auditoriaRouter } from "./routes/auditoriaRoutes";
import { RegraNegocioError } from "./utils/helpers";

const app = express();
app.use(express.json());

app.use(sessaoRouter);
app.use(transferenciaRouter);
app.use(auditoriaRouter);

app.get("/health", (_req, res) => res.json({ status: "ok" }));

// Tratamento de erro global (validacao Zod + regras de negocio + erros gerais)
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof ZodError) {
    return res.status(400).json({ erro: "Dados invalidos", detalhes: err.errors });
  }
  if (err instanceof RegraNegocioError) {
    return res.status(400).json({ erro: err.message });
  }
  console.error(err);
  return res.status(500).json({ erro: "Erro interno do servidor" });
});

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
app.listen(PORT, () => {
  console.log(`Sistema de Custodia do Caixa rodando na porta ${PORT}`);
});

export default app;
