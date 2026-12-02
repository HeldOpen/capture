/** Elements carrying this attribute are replaced by a grey box in replays and skipped in screenshots. */
export const BLOCK_ATTR = 'data-ho-block';

/** Text under elements carrying this attribute is masked in replays and screenshots. */
export const MASK_ATTR = 'data-ho-mask';

/** Spread onto an element: `<section {...blockProps}>`. Constant objects — no wrapper DOM, no typos. */
export const blockProps = { [BLOCK_ATTR]: '' } as const;
export const maskProps = { [MASK_ATTR]: '' } as const;

/** Attribute on the widget's own shadow host; never recorded, never screenshotted. */
export const ROOT_ATTR = 'data-ho-capture-root';

/** Attribute on the launcher's shadow host; like ROOT_ATTR hosts it is never recorded. */
export const WIDGET_ROOT_ATTR = 'data-ho-widget-root';
