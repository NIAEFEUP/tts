import { CardDescription, CardTitle } from '../../../ui/card'
import { Avatar } from '../../../ui/new/avatar'
import studentInfoService from '../../../../api/services/studentInfo'

export const Person = ({ name, nmec }: { name: string; nmec: string }) => (
  <div className="flex gap-1 items-center">
    <Avatar size="2xl" className="shrink-0">
      <Avatar.Image src={studentInfoService.getStudentPictureUrl(nmec)} alt="Foto do estudante" />
      <Avatar.Fallback>{name}</Avatar.Fallback>
    </Avatar>
    <div className="flex flex-col gap-1">
      <CardTitle>
        <a
          className="hover:underline"
          href={`https://sigarra.up.pt/feup/pt/fest_geral.cursos_list?pv_num_unico=${nmec}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {name}
        </a>
      </CardTitle>
      <CardDescription>{nmec}</CardDescription>
    </div>
  </div>
)
