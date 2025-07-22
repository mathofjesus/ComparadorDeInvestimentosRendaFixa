import java.util.Scanner;
import java.text.NumberFormat;
import java.util.Locale;

public class ComparadorInvestimentos {
    
    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);
        Locale localeBR = new Locale("pt", "BR");
        
        // Dados de mercado (ajustáveis)
        final double CDI_ANUAL = 0.149; // 14.9% a.a.
        final double SELIC_ANUAL = 0.15; // 15% a.a.
        
        System.out.println("\n=== COMPARADOR DE INVESTIMENTOS CDB vs LCI/LCA vs TESOURO SELIC ===\n");
        
        // Entrada de dados
        System.out.print("Valor investido (R$): ");
        double valorInicial = scanner.nextDouble();
        
        System.out.print("Prazo em dias: ");
        int prazoDias = scanner.nextInt();
        
        System.out.print("% do CDI para CDB (ex: 110): ");
        double percentualCDB = scanner.nextDouble() / 100;
        
        System.out.print("% do CDI para LCI/LCA (ex: 95): ");
        double percentualLCI = scanner.nextDouble() / 100;
        
        // Cálculos
        double resultadoCDB = calcularCDB(valorInicial, percentualCDB, CDI_ANUAL, prazoDias);
        double resultadoLCI = calcularLCILCA(valorInicial, percentualLCI, CDI_ANUAL, prazoDias);
        double resultadoTesouro = calcularTesouroSelic(valorInicial, SELIC_ANUAL, prazoDias);
        
        // Resultados formatados
        NumberFormat nf = NumberFormat.getCurrencyInstance(localeBR);
        
        System.out.println("\n=== RESULTADOS ===");
        System.out.println("CDB (" + (percentualCDB*100) + "% CDI): " + nf.format(resultadoCDB));
        System.out.println("LCI/LCA (" + (percentualLCI*100) + "% CDI): " + nf.format(resultadoLCI));
        System.out.println("Tesouro Selic: " + nf.format(resultadoTesouro));
        
        // Recomendação
        System.out.println("\n=== RECOMENDAÇÃO ===");
        if (resultadoCDB > resultadoLCI && resultadoCDB > resultadoTesouro) {
            System.out.println("CDB é a melhor opção");
        } else if (resultadoLCI > resultadoCDB && resultadoLCI > resultadoTesouro) {
            System.out.println("LCI/LCA é a melhor opção");
        } else {
            System.out.println("Tesouro Selic é a melhor opção");
        }
        
        scanner.close();
    }
    
    private static double calcularCDB(double valor, double percentualCDI, double cdiAnual, int prazoDias) {
        double aliquotaIR = determinarAliquotaIR(prazoDias);
        double taxaAnual = cdiAnual * percentualCDI;
        double montanteBruto = valor * Math.pow(1 + taxaAnual, (double) prazoDias / 252);
        double rendimento = montanteBruto - valor;
        return montanteBruto - (rendimento * aliquotaIR);
    }
    
    private static double calcularLCILCA(double valor, double percentualCDI, double cdiAnual, int prazoDias) {
        double taxaAnual = cdiAnual * percentualCDI;
        return valor * Math.pow(1 + taxaAnual, (double) prazoDias / 252);
    }
    
    private static double calcularTesouroSelic(double valor, double selicAnual, int prazoDias) {
        double aliquotaIR = determinarAliquotaIR(prazoDias);
        double montanteBruto = valor * Math.pow(1 + selicAnual, (double) prazoDias / 252);
        double rendimento = montanteBruto - valor;
        return montanteBruto - (rendimento * aliquotaIR);
    }
    
    private static double determinarAliquotaIR(int prazoDias) {
        if (prazoDias <= 180) return 0.225;
        if (prazoDias <= 360) return 0.20;
        if (prazoDias <= 720) return 0.175;
        return 0.15;
    }
}