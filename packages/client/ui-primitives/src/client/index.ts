/**
 * Cordis-free React primitives styled only through `--dsw-*` tokens.
 */

export type { CodeToolbarLabels } from './CodeToolbar.tsx'
export { UserMessageBubble } from './UserMessageBubble.tsx'
export type { UserMessageBubbleProps } from './UserMessageBubble.tsx'
export { StateDot } from './StateDot.tsx'
export type { StateDotState } from './StateDot.tsx'
export { DisclosureRow } from './DisclosureRow.tsx'
export type { DisclosureRowProps } from './DisclosureRow.tsx'
export { DisclosureAccessoryProvider } from './DisclosureAccessory.tsx'
export type { DisclosureAccessoryProviderProps } from './DisclosureAccessory.tsx'
export { InspectButton } from './InspectButton.tsx'
export type { InspectButtonProps } from './InspectButton.tsx'
export { AnimatedRows } from './AnimatedRows.tsx'
export type { AnimatedRowsProps } from './AnimatedRows.tsx'
export { useRowDragPreview } from './useRowDragPreview.ts'
export { TextShimmer } from './TextShimmer.tsx'
export type { TextShimmerProps } from './TextShimmer.tsx'
export { FailureNotice, useRetryNotice } from './FailureNotice.tsx'
export { Button } from './Button.tsx'
export type { ButtonVariant } from './Button.tsx'
export { ZoomControls } from './ZoomControls.tsx'
export type { ZoomControlsHandle } from './ZoomControls.tsx'
export { DOCUMENT_ZOOM } from './document-zoom.ts'
export type { DocumentZoomLabels } from './document-zoom.ts'
export { Pill } from './Pill.tsx'
export { SegmentedTabs } from './SegmentedTabs.tsx'
export type { SegmentedTab } from './SegmentedTabs.tsx'
export { Tag } from './Tag.tsx'
export type { TagTone } from './Tag.tsx'
export { PathLabel } from './PathLabel.tsx'
export { MarqueeText, useHoverMarquee } from './Marquee.tsx'
export type { HoverMarquee, HoverMarqueeOptions, MarqueeTextProps } from './Marquee.tsx'
export { Switch } from './Switch.tsx'
export { SegmentedControl } from './SegmentedControl.tsx'
export type { SegmentedControlOption } from './SegmentedControl.tsx'
export { Checkbox } from './Checkbox.tsx'
export { Input } from './Input.tsx'
export { InlineEditor } from './InlineEditor.tsx'
export { useRetryMenu, type MenuRetry } from './useRetryMenu.tsx'
export { Menu, MenuItemButton } from './Menu.tsx'
export { MenuSurface, MENU_TRANSITION_MS } from './MenuSurface.tsx'
export type { MenuSurfaceProps } from './MenuSurface.tsx'
export { MenuGroup, observeStickyMenuGroups } from './MenuGroup.tsx'
export type { MenuItemButtonProps, MenuEntry, MenuItem, MenuSeparator, MenuLabel } from './Menu.tsx'
// Fork-owned submenu menu: upstream `Menu`'s nested card is unreachable at
// speed and unclamped against the viewport, and fixes parked in it are reverted
// by the next upstream merge. Fork surfaces with submenus use this instead.
export { SubmenuMenu, MENU_FLYOUT_WIDTH } from './SubmenuMenu.tsx'
export type { SubmenuMenuProps, SubmenuEntry, SubmenuBlock } from './SubmenuMenu.tsx'
export { isInsideRect, placeSubmenu, submenuCorridor, SUBMENU_GAP, SUBMENU_VIEWPORT_MARGIN } from './submenu-placement.ts'
export type {
  SubmenuPlacement, SubmenuPlacementOptions, SubmenuRect, SubmenuSide, SubmenuSize, SubmenuViewport,
} from './submenu-placement.ts'
export { useAnchoredMaxHeight } from './useAnchoredMaxHeight.ts'
// Fork-owned JS anchoring: upstream replaced `useAnchoredPosition` with CSS
// anchor positioning in dsh-v0.2.2-rc.1, but the fork's custom portaled panels
// (ui-sdkwork-automation, ui-sdkwork-git) still place themselves with it. Keep
// our own copy so those imports survive the next upstream sync unchanged.
export { useAnchoredPosition } from './useAnchoredPosition.ts'
export type { AnchoredPositionOptions } from './useAnchoredPosition.ts'
export { useDismissOnOutsidePointer } from './useDismissOnOutsidePointer.ts'
export { HoverCard } from './HoverCard.tsx'
export { HoverCardGroup } from './HoverCardGroup.tsx'
export { usePointerGrace } from './pointer-grace.ts'
export { ShortcutKeys } from './ShortcutKeys.tsx'
export { observeComposition } from './keyboard-composition.ts'
export { focusWithoutRing, isMobileDevice } from './focus.ts'
export { closeTopModal, isBehindModal, modalSelector, useModalLayer } from './useModalLayer.ts'
export { Modal } from './Modal.tsx'
export { WideModal } from './WideModal.tsx'
export type { WideModalProps } from './WideModal.tsx'
export { Drawer } from './Drawer.tsx'
export type { DrawerProps } from './Drawer.tsx'
export { RiskConfirmation } from './RiskConfirmation.tsx'
export type { RiskConfirmationProps, RiskConfirmationRemember } from './RiskConfirmation.tsx'
export { ConnectionIndicator } from './ConnectionIndicator.tsx'
export type { ConnectionIndicatorState } from './ConnectionIndicator.tsx'
export { FishLogo, FISH_LOGO_PATH, FISH_LOGO_VIEWBOX } from './FishLogo.tsx'
// Fork-owned brand art: fork surfaces render BirdLogo and BirdWordmark, never the
// upstream fish or the upstream wordmark.
export { BirdLogo } from './BirdLogo.tsx'
export { BirdWordmark } from './BirdWordmark.tsx'
export type { BirdWordmarkProps } from './BirdWordmark.tsx'
// Fork-owned login surface: the desktop welcome window and the web account
// dialog render this one component, so every login entry has identical brand,
// welcome copy, and action layout (AGENTS.md, "BirdCoder brand assets").
export { LoginPanel } from './LoginPanel.tsx'
export type { LoginAction, LoginFooterLink, LoginPanelProps, LoginWelcomeCopy } from './LoginPanel.tsx'
export {
  DEFAULT_BRAND_NAME, DEFAULT_COMPANY_NAME, DEFAULT_IAM_AUTHORIZE_BASE_URL, DEFAULT_IAM_BASE_URL,
  DEFAULT_IAM_CLIENT_ID, DEFAULT_IAM_REDIRECT_URI, OEM_BOOT_GLOBAL,
  readOemBrandName, readOemCompanyName, readOemEnvironment, readOemIamAuthorizeBaseUrl, readOemIamBaseUrl,
  readOemIamClientId, readOemIamRedirectUri, readOemShowApiKeyEntry,
} from './oem-brand.ts'
export { BrandWordmark } from './BrandWordmark.tsx'
export type { BrandWordmarkProps } from './BrandWordmark.tsx'
export {
  PermissionIconAutoReviewMedium, PermissionIconAutoReviewRegular,
  PermissionIconAutoReviewOffMedium, PermissionIconAutoReviewOffRegular,
  PermissionIconFullAccessMedium, PermissionIconFullAccessRegular,
  PermissionIconReadOnlyMedium, PermissionIconReadOnlyRegular,
  PermissionIconWorkspaceWriteMedium, PermissionIconWorkspaceWriteRegular,
} from './PermissionIcon.tsx'
export { ReferenceIconMedium, ReferenceIconRegular } from './ReferenceIcon.tsx'
export type { ReferenceIconKind, ReferenceIconProps } from './ReferenceIcon.tsx'
export { LinkIconMedium, LinkIconRegular, classifyLinkPath } from './LinkIcon.tsx'
export type { LinkIconKind, LinkIconProps } from './LinkIcon.tsx'
export { FileTypeIcon, classifyFileType, fileExtension } from './FileTypeIcon.tsx'
export type {
  CodeFileType, FileType, FileTypeIconProps, FileTypeKind, FileTypeProjectContext,
} from './FileTypeIcon.tsx'
export { UserTextRun, ReferenceChip, type UserTextRunProps, type ReferenceChipProps } from './user-text.tsx'
export { Tooltip } from './Tooltip.tsx'
export type { TooltipSide } from './Tooltip.tsx'
export { pointerModality } from './input-modality.ts'
export { Toast } from './Toast.tsx'
export { fileSizeText } from './file-size.ts'
export { writeClipboard } from './clipboard.ts'
export type { FileDragActions, FileDragSource, PreparedFileDrag } from './file-drag-actions.ts'
export { DraggableImage } from './DraggableImage.tsx'
export type { DraggableImageProps } from './DraggableImage.tsx'
export { DropZone } from './DropZone.tsx'
export type { DropZoneProps, DropZoneRect } from './DropZone.tsx'
export { useClipboardCopy } from './use-clipboard-copy.ts'
export type { ClipboardCopyState } from './use-clipboard-copy.ts'
export { SettingsForm } from './settings-form/SettingsForm.tsx'
export type { SettingsFormLabels, SettingsFormProps } from './settings-form/SettingsForm.tsx'
export { SettingsSecretField, SettingsValueField } from './settings-form/fields.tsx'
export type { SettingsFieldProps } from './settings-form/fields.tsx'
export { SettingsFormModel, settingsNumberField, settingsTextField } from './settings-form/form-model.ts'
export type {
  SettingsFieldSpec, SettingsFieldState, SettingsFieldWrite, SettingsFormActions, SettingsFormPathOp, SettingsFormScope,
  SettingsFormScopeSnapshot, SettingsFormShell, SettingsSecretSpec,
} from './settings-form/form-model.ts'
export { CODE_HIGHLIGHT_EXTENSIONS, languageForPath, useCodeHighlighter } from './code-highlighting.ts'
export type { CodeHighlighter, HighlightSpan } from './code-highlighting.ts'
export { relativeTime } from './relative-time.ts'
export { isDarwinDesktop } from './darwin-desktop.ts'
export type { RelativeTime, RelativeTimeUnit } from './relative-time.ts'
export { JsonTree } from './JsonTree.tsx'
export type { JsonTreeProps, JsonTreeLabels } from './JsonTree.tsx'
export { TerminalBlock, DEFAULT_TERMINAL_MAX_LINES } from './TerminalBlock.tsx'
export { CommandText } from './CommandText.tsx'
export type { CommandTextProps } from './CommandText.tsx'
export type { TerminalBlockProps, TerminalBlockLabels } from './TerminalBlock.tsx'
export { ReadBlock, DEFAULT_READ_MAX_LINES } from './ReadBlock.tsx'
export type { ReadBlockProps, ReadBlockLine, ReadBlockLabels } from './ReadBlock.tsx'
export { DiffBlock, DEFAULT_DIFF_MAX_LINES, diffTotals } from './DiffBlock.tsx'
export type { DiffBlockProps, DiffHunk, DiffBlockLabels } from './DiffBlock.tsx'
export { SearchBlock, DEFAULT_SEARCH_MAX_LINES } from './SearchBlock.tsx'
export type {
  SearchBlockProps, SearchMatchesBlockProps, SearchPathsBlockProps, SearchFileGroup, SearchBlockLineMatch,
  SearchBlockLabels,
} from './SearchBlock.tsx'
export { WebBlock, webImagePreviews } from './WebBlock.tsx'
export type {
  WebBlockProps, WebSearchBlockProps, WebFetchBlockProps, WebSourceView, WebSourceImageView, WebBlockLabels,
  WebImagePreview,
} from './WebBlock.tsx'
export { CodeBlock } from './markdown/CodeBlock.tsx'
export type { CodeBlockProps } from './markdown/CodeBlock.tsx'
export { FenceCodeBlock, FenceMathBlock } from './markdown/FenceBlocks.tsx'
export type { FenceCodeBlockProps } from './markdown/FenceBlocks.tsx'
export { JsonBlock } from './markdown/JsonBlock.tsx'
export { MarkdownDelegateProvider, useMarkdownDelegate } from './markdown/MarkdownDelegate.tsx'
export type { MarkdownDelegate, MarkdownDelegateProviderProps, MarkdownExternalLinkHandler, MarkdownDelegateFenceInfo } from './markdown/MarkdownDelegate.tsx'
export { DetailDocument, detailDocumentState, useDetailDocumentLabels } from './DetailDocument.tsx'
export type { DetailDocumentCopy, DetailDocumentLabels, DetailDocumentRead, DetailDocumentState } from './DetailDocument.tsx'
export { MarkdownText } from './markdown/MarkdownText.tsx'
export type { MarkdownCodeLabels, MarkdownFileMentions, MarkdownLabels, MarkdownPathImages } from './markdown/MarkdownText.tsx'
export { extractMarkdownPlainText } from './markdown/plain-text.ts'
export type { MarkdownPlainTextMode, MarkdownPlainTextOptions } from './markdown/plain-text.ts'
export * from './icons/index.tsx'
export {
  PluginArtworkTerminal, PluginArtworkLoop, PluginArtworkSubagent, PluginArtworkSearch, PluginArtworkDefault,
} from './plugin-artwork.tsx'
export { GuideArtworkBrowser, GuideArtworkFiles } from './guide-artwork.tsx'
export { ImageLightbox } from './ImageLightbox.tsx'
export type { ImageLightboxLabels } from './ImageLightbox.tsx'
export {
  marketErrorMessage, normalizeMarketError, readMarketError, withReadableClientErrors,
} from './marketError.ts'
export type { MarketErrorInfo, MarketErrorKind } from './marketError.ts'

export { QuotePreview } from './QuotePreview.tsx'
export type { QuotePreviewProps, QuotePreviewRemoval, QuoteSummary } from './QuotePreview.tsx'
export { formatQuoteText } from './markdown/quote-text.ts'

export type { MarkdownMenuTarget } from './markdown/MarkdownDelegate.tsx'

/** Browser plugin body of the `immediately` row, which registers nothing; other bundles require the exports of this module. */
export function apply(): void {}
