import { createElement, Fragment, type ReactNode } from 'react'

/** Stands for `@radix-ui/react-dialog` where a page is rendered to text: the real one draws nothing before it is mounted. */
type Part = (props: { children?: ReactNode }) => ReactNode
const plain: Part = ({ children }) => createElement(Fragment, null, children)
export { plain as Root, plain as Portal, plain as Overlay, plain as Content, plain as Title, plain as Description, plain as Close }
