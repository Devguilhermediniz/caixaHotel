import { Decimal } from "@prisma/client/runtime/library";

/**
 * Tolerancia de tempo (em minutos) entre o horario do EVENTO fisico
 * (sangria, reposicao etc) e o horario em que ele foi REGISTRADO no
 * sistema. Acima disso, o registro entra como ATRASADO e gera um
 * apontamento individual para o operador.
 */
export const TOLERANCIA_REGISTRO_MINUTOS = 15;

/**
 * Tolerancia monetaria para considerar uma transferencia "sem
 * diferenca". Evita gerar ocorrencias por arredondamento de centavos.
 */
export const TOLERANCIA_DIFERENCA = 0.0;

/** Converte Decimal do Prisma (ou number/string) para number JS. */
export function toNumber(value: Decimal | number | string): number {
  if (value instanceof Decimal) return value.toNumber();
  return typeof value === "string" ? parseFloat(value) : value;
}

/** Arredonda para 2 casas decimais evitando erros de ponto flutuante. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Diferenca em minutos entre duas datas (b - a), sempre positiva. */
export function diffEmMinutos(a: Date, b: Date): number {
  return Math.abs((b.getTime() - a.getTime()) / 60000);
}

export class RegraNegocioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegraNegocioError";
  }
}
