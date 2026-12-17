import { Decimal } from "@prisma/client/runtime/library";

export interface EmiScheduleInstallment {
  installmentNumber: number;
  principalComponent: number;
  interestComponent: number;
  totalAmount: number;
}

export interface InterestCalculationResult {
  totalInterest: number;
  totalPayable: number;
  monthlyEmi: number;
  schedule: EmiScheduleInstallment[];
}

export interface InterestCalculatorStrategy {
  calculate(financedAmount: number, annualRate: number, tenureMonths: number): InterestCalculationResult;
}

export class SimpleInterestStrategy implements InterestCalculatorStrategy {
  calculate(financedAmount: number, annualRate: number, tenureMonths: number): InterestCalculationResult {
    // Interest = Principal * Rate * Time
    const rateFraction = annualRate / 100;
    const timeFraction = tenureMonths / 12;
    const totalInterest = Math.round(financedAmount * rateFraction * timeFraction * 100) / 100;
    const totalPayable = financedAmount + totalInterest;
    const monthlyEmi = Math.round((totalPayable / tenureMonths) * 100) / 100;

    const schedule: EmiScheduleInstallment[] = [];
    const basePrincipal = Math.round((financedAmount / tenureMonths) * 100) / 100;
    const baseInterest = Math.round((totalInterest / tenureMonths) * 100) / 100;

    let accumulatedPrincipal = 0;
    let accumulatedInterest = 0;

    for (let i = 1; i <= tenureMonths; i++) {
      let principalComp = basePrincipal;
      let interestComp = baseInterest;

      // Adjust for rounding differences on the last installment
      if (i === tenureMonths) {
        principalComp = Math.round((financedAmount - accumulatedPrincipal) * 100) / 100;
        interestComp = Math.round((totalInterest - accumulatedInterest) * 100) / 100;
      } else {
        accumulatedPrincipal += principalComp;
        accumulatedInterest += interestComp;
      }

      schedule.push({
        installmentNumber: i,
        principalComponent: principalComp,
        interestComponent: interestComp,
        totalAmount: Math.round((principalComp + interestComp) * 100) / 100,
      });
    }

    return {
      totalInterest,
      totalPayable,
      monthlyEmi,
      schedule,
    };
  }
}

export class FlatInterestStrategy implements InterestCalculatorStrategy {
  calculate(financedAmount: number, annualRate: number, tenureMonths: number): InterestCalculationResult {
    // Flat interest calculates same as simple interest divided evenly
    const simple = new SimpleInterestStrategy();
    return simple.calculate(financedAmount, annualRate, tenureMonths);
  }
}

export class ReducingBalanceStrategy implements InterestCalculatorStrategy {
  calculate(financedAmount: number, annualRate: number, tenureMonths: number): InterestCalculationResult {
    const monthlyRate = annualRate / (12 * 100);
    let monthlyEmi = 0;

    if (monthlyRate === 0) {
      monthlyEmi = Math.round((financedAmount / tenureMonths) * 100) / 100;
    } else {
      // EMI = P * r * (1 + r)^n / ((1 + r)^n - 1)
      const num = financedAmount * monthlyRate * Math.pow(1 + monthlyRate, tenureMonths);
      const den = Math.pow(1 + monthlyRate, tenureMonths) - 1;
      monthlyEmi = Math.round((num / den) * 100) / 100;
    }

    const schedule: EmiScheduleInstallment[] = [];
    let outstandingBalance = financedAmount;
    let totalInterest = 0;

    for (let i = 1; i <= tenureMonths; i++) {
      const interestComp = Math.round((outstandingBalance * monthlyRate) * 100) / 100;
      let principalComp = Math.round((monthlyEmi - interestComp) * 100) / 100;

      // Adjust for rounding differences on the last installment
      if (i === tenureMonths || principalComp > outstandingBalance) {
        principalComp = Math.round(outstandingBalance * 100) / 100;
      }

      totalInterest += interestComp;
      outstandingBalance = Math.max(0, Math.round((outstandingBalance - principalComp) * 100) / 100);

      schedule.push({
        installmentNumber: i,
        principalComponent: principalComp,
        interestComponent: interestComp,
        totalAmount: Math.round((principalComp + interestComp) * 100) / 100,
      });
    }

    const totalPayable = financedAmount + totalInterest;

    return {
      totalInterest: Math.round(totalInterest * 100) / 100,
      totalPayable: Math.round(totalPayable * 100) / 100,
      monthlyEmi: Math.round((totalPayable / tenureMonths) * 100) / 100,
      schedule,
    };
  }
}

export class ZeroInterestStrategy implements InterestCalculatorStrategy {
  calculate(financedAmount: number, annualRate: number, tenureMonths: number): InterestCalculationResult {
    const totalInterest = 0;
    const totalPayable = financedAmount;
    const monthlyEmi = Math.round((financedAmount / tenureMonths) * 100) / 100;

    const schedule: EmiScheduleInstallment[] = [];
    let accumulatedPrincipal = 0;

    for (let i = 1; i <= tenureMonths; i++) {
      let principalComp = monthlyEmi;

      if (i === tenureMonths) {
        principalComp = Math.round((financedAmount - accumulatedPrincipal) * 100) / 100;
      } else {
        accumulatedPrincipal += principalComp;
      }

      schedule.push({
        installmentNumber: i,
        principalComponent: principalComp,
        interestComponent: 0,
        totalAmount: principalComp,
      });
    }

    return {
      totalInterest,
      totalPayable,
      monthlyEmi,
      schedule,
    };
  }
}

export class InterestCalculatorService {
  static getStrategy(type: string): InterestCalculatorStrategy {
    switch (type) {
      case "Reducing Balance":
        return new ReducingBalanceStrategy();
      case "Zero Interest":
        return new ZeroInterestStrategy();
      case "Flat Interest":
        return new FlatInterestStrategy();
      case "Simple Interest":
      default:
        return new SimpleInterestStrategy();
    }
  }
}
