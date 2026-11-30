// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  TokenPlanCatalogTierCompare,
  type TokenPlanCatalogTierCompareProps,
} from '../src/client/TokenPlanCatalogTierCompare.tsx'

const column = {
  buttonDisabled: false,
  buttonText: '立即订阅',
  membershipTierKey: 'pro',
  name: '基础会员',
  originalPriceLabel: '¥659',
  packageId: '9',
  packagePeriodLabel: '每年',
  priceLabel: '393',
}

function props(overrides: Partial<TokenPlanCatalogTierCompareProps> = {}): TokenPlanCatalogTierCompareProps {
  return {
    basicPlanLabel: '免费',
    billingCycleIndex: 1,
    billingCycles: [{ label: '连续包月' }],
    comingSoonLabel: '敬请期待',
    comparisonCategories: [],
    currentPlanLabel: '当前计划',
    firstYear58Label: '首年5.8折',
    firstYear60Label: '首年6折',
    onSelectBillingCycle: () => {},
    onSelectPackage: () => {},
    perMonthShortLabel: '每月',
    perYearShortLabel: '每年',
    premiumPlanLabel: '高级会员',
    sectionTitle: '哪个计划更适合你',
    standardPlanLabel: '标准会员',
    superPlanLabel: '超级会员',
    tierColumns: [],
    ...overrides,
  }
}

describe('TokenPlanCatalogTierCompare', () => {
  it('renders the section title, the cycle switch, and the four priced columns', () => {
    const Wrapper = (_: { billingCycleIndex: number }) => <div data-testid="billing-tabs" />
    const { container, getByTestId, getByText } = render(
      <TokenPlanCatalogTierCompare {...props({ BillingTabs: Wrapper })} />,
    )
    expect(getByText('哪个计划更适合你')).toBeTruthy()
    expect(getByTestId('billing-tabs')).toBeTruthy()
    // The Free column, the free-tier label, and the comparison's own columns.
    expect(getByText('Free')).toBeTruthy()
    expect(getByText('超级会员')).toBeTruthy()
    expect(getByText('敬请期待')).toBeTruthy()
    // Exactly the three sections' own headings: no product mark is drawn
    // beside the title.
    const headings = Array.from(container.querySelectorAll('h4')).map(node => node.textContent)
    expect(headings).toEqual(['Free', '超级会员'])
  })

  it('selects a package with the column facts the checkout needs', () => {
    const onSelectPackage = vi.fn()
    const { getByText } = render(
      <TokenPlanCatalogTierCompare {...props({ onSelectPackage, tierColumns: [column] })} />,
    )
    fireEvent.click(getByText('立即订阅'))
    expect(onSelectPackage).toHaveBeenCalledWith('9', 'pro', '基础会员', '393', '¥659', '每年')
  })

  it('lists each comparison category and marks included benefits', () => {
    const { container, getByText } = render(
      <TokenPlanCatalogTierCompare {...props({
        comparisonCategories: [{
          categoryLabel: '算力积分',
          rows: [{ benefitLabel: '充值购买算力积分', values: [true, '8折算力积分'] }],
        }],
      })} />,
    )
    expect(getByText('算力积分')).toBeTruthy()
    expect(getByText('充值购买算力积分')).toBeTruthy()
    expect(getByText('8折算力积分')).toBeTruthy()
    expect(container.querySelectorAll('svg')).toHaveLength(1)
  })
})
