import { ArchiveBoxIcon, ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/outline'
import { Button } from '../../../../ui/new/button'
import { CardDescription, CardHeader, CardTitle } from '../../../../ui/card'
import { Tooltip } from '../../../../ui/new/tooltip'
import { Avatar } from '../../../../ui/new/avatar'
import RequestCardClassBadge from './RequestCardClassBadge'
import { useContext, useEffect } from 'react'
import { StudentRequestCardStatus } from '../../../../../utils/requests'
import { RequestCardStatus } from './RequestCardStatus'
import { DirectExchangeRequest } from '../../../../../@types'
import ExchangeRequestCommonContext, {
  CommonExchangeRequest,
} from '../../../../../contexts/ExchangeRequestCommonContext'
import { RequestCardPendingMotive } from './RequestCardPendingMotive'
import studentInfoService from '../../../../../api/services/studentInfo'

type Props = {
  name: string
  username: string
  hovered: boolean
  request: CommonExchangeRequest
  openHook: [boolean, React.Dispatch<React.SetStateAction<boolean>>]
  showRequestStatus?: boolean
  hideAbility?: boolean
  hideHandler: () => void
  classUserGoesToName: string
  showPendingMotive?: boolean
}

export const CommonCardHeader = ({
  name,
  username,
  hovered,
  request,
  openHook,
  hideAbility = true,
  showRequestStatus = false,
  hideHandler,
  classUserGoesToName,
  showPendingMotive = false,
}: Props) => {
  const [open, setOpen] = openHook
  const { requestStatus, setRequestStatus } = useContext(ExchangeRequestCommonContext)

  useEffect(() => {
    if (!showRequestStatus) return

    if (request.canceled) {
      setRequestStatus(StudentRequestCardStatus.CANCELED)
      return
    }

    setRequestStatus(request.accepted ? StudentRequestCardStatus.ACCEPTED : StudentRequestCardStatus.PENDING)

    if (request.type === 'directexchange') {
      ;(request as DirectExchangeRequest).options = (request as DirectExchangeRequest).options.filter(
        (option) => option.participant_nmec === username,
      )
    }
  }, [request])

  return (
    <CardHeader className="flex flex-row gap-x-2 items-center p-4">
      <Avatar className="shrink-0 shadow-md">
        <Avatar.Image src={studentInfoService.getStudentPictureUrl(username)} />
        <Avatar.Fallback>{name}</Avatar.Fallback>
      </Avatar>
      <div className="flex flex-row justify-between items-center w-full">
        <div className="flex flex-col w-full text-left">
          <div className="flex flex-row justify-between w-full items-center">
            <CardTitle>{name}</CardTitle>
            {showRequestStatus && (
              <div className="flex items-center space-x-2">
                <RequestCardStatus status={requestStatus} />
              </div>
            )}
            <div className="flex flex-row items-center">
              {hideAbility && (
                <Tooltip>
                  <Tooltip.Trigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      square
                      onClick={() => {
                        hideHandler()
                      }}
                    >
                      <ArchiveBoxIcon className="h-5 w-5" />
                    </Button>
                  </Tooltip.Trigger>
                  <Tooltip.Content>
                    <p>Esconder</p>
                  </Tooltip.Content>
                </Tooltip>
              )}

              {open ? (
                <Button variant="ghost" size="sm" square onClick={() => setOpen(false)}>
                  <ChevronUpIcon className="h-5 w-5" />
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  square
                  onClick={() => {
                    setOpen(true)
                  }}
                >
                  <ChevronDownIcon className="h-5 w-5" />
                </Button>
              )}
            </div>
          </div>
          <CardDescription className="flex flex-col gap-y-2">
            <div>
              {open ? (
                <p>{username}</p>
              ) : (
                <div className="flex flex-row gap-x-1 gap-y-2 flex-wrap">
                  {request.options?.map((option) => {
                    return (
                      <RequestCardClassBadge
                        key={option.course_info.acronym + `${crypto.randomUUID()}`}
                        option={option}
                        requestCardHovered={hovered}
                        classUserGoesToName={option[classUserGoesToName]?.name || ''}
                      />
                    )
                  })}
                </div>
              )}
            </div>
            <div>{showPendingMotive && <RequestCardPendingMotive request={request as DirectExchangeRequest} />}</div>
          </CardDescription>
        </div>
      </div>
    </CardHeader>
  )
}
